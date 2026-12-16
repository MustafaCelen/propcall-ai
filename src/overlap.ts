// Liste çakışması (overlap) izleme — admin paneli (bkz. public/admin.html).
//
// Sistem geneli soğuma kuralları (calls.ts: 30 gün "görüşülmüş", 7 gün "aranmış") aynı
// kişinin birden fazla danışman tarafından aranmasını ENGELLER; bu modül ise ne kadar
// çakışma OLDUĞUNU gösterir: pencere içinde kaç numara birden fazla danışmanca çevrildi,
// hangi danışman çiftleri ne kadar örtüşüyor, aktif listelerde (henüz aranmamış kişiler
// dahil) başka danışmanla ortak kaç numara var, kural kaç kişiyi atlattı. Telefonlar
// maskelenir — admin için sayılar önemli, numaranın kendisi değil.

import pool from './db';
import { listUsers } from './users';
import { normalizePhone } from './dncList';
import { GLOBAL_ANSWERED_COOLDOWN_DAYS, GLOBAL_DIALED_COOLDOWN_DAYS } from './calls';
import { CampaignContact } from './campaigns';

export interface OverlapUserRow {
  userId: string;
  name: string | null;
  email: string;
  dials: number;              // pencere içinde çevirdiği arama sayısı
  phones: number;             // çevirdiği farklı numara
  sharedPhones: number;       // bu numaralardan başka bir danışmanın da çevirdiği
  listContacts: number;       // aktif listelerindeki (draft/running/paused) kişi
  listSharedWithOthers: number; // aktif listelerinde başka danışmanın aktif listesinde de olan
  listDialedByOthers: number; // aktif listelerinde pencere içinde başka danışmanca aranmış
  skippedAnswered: number;    // 30 gün kuralıyla atlanan (pencerede güncellenen kampanyalar)
  skippedDialed: number;      // 7 gün kuralıyla atlanan
}

export interface OverlapPairRow { a: string; b: string; aName: string; bName: string; sharedDialed: number; sharedInLists: number }

export interface OverlapPhoneRow { phoneMasked: string; users: string[]; dials: number; campaigns: number; lastDial: string }

export interface OverlapReport {
  days: number;
  rules: { answeredDays: number; dialedDays: number };
  summary: {
    dials: number; phones: number; phonesMultiUser: number; phonesMultiCampaign: number;
    listContacts: number; listPhonesMultiUser: number; skippedAnswered: number; skippedDialed: number;
  };
  users: OverlapUserRow[];
  pairs: OverlapPairRow[];
  topPhones: OverlapPhoneRow[];
}

function mask(phone: string): string {
  const p = phone.replace(/\s+/g, '');
  if (p.length <= 7) return '***' + p.slice(-2);
  return p.slice(0, 5) + '***' + p.slice(-4);
}

function pairKey(a: string, b: string): string { return a < b ? `${a}|${b}` : `${b}|${a}`; }

export async function getOverlapReport(days: number): Promise<OverlapReport> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [users, dialRows, listRows, skipRows] = await Promise.all([
    listUsers(),
    pool.query<{ user_id: string; phone: string; campaign_id: string | null; start_time: string }>(
      `SELECT user_id, data->>'customerPhone' AS phone, data->>'campaignId' AS campaign_id, start_time
       FROM calls
       WHERE start_time >= $1 AND is_practice = false AND data->>'customerPhone' IS NOT NULL`,
      [since],
    ),
    pool.query<{ id: string; user_id: string; contacts: CampaignContact[] }>(
      `SELECT id, user_id, contacts FROM campaigns WHERE status IN ('draft','running','paused')`,
    ),
    // Soğuma kuralının atlattığı kişiler: pencere içinde güncellenen kampanyaların
    // skipReason metinleri (başka bir kaynak yok — motor sayaç tutmuyor).
    pool.query<{ user_id: string; reason: string; n: string }>(
      `SELECT camp.user_id, c->>'skipReason' AS reason, COUNT(*)::text AS n
       FROM campaigns camp, jsonb_array_elements(camp.contacts) c
       WHERE camp.updated_at >= $1 AND c->>'skipReason' LIKE '%PropCall üzerinden%'
       GROUP BY camp.user_id, c->>'skipReason'`,
      [since],
    ),
  ]);

  const userById = new Map(users.map(u => [u.id, u]));
  const nameOf = (id: string) => userById.get(id)?.name || userById.get(id)?.email || id;

  // Çevrilen numaralar
  const phoneUsers = new Map<string, Set<string>>();
  const phoneCamps = new Map<string, Set<string>>();
  const phoneDials = new Map<string, number>();
  const phoneLast  = new Map<string, string>();
  const userDials  = new Map<string, number>();
  const userPhones = new Map<string, Set<string>>();
  for (const r of dialRows.rows) {
    const phone = normalizePhone(r.phone);
    if (!phone) continue;
    (phoneUsers.get(phone) ?? phoneUsers.set(phone, new Set()).get(phone)!).add(r.user_id);
    if (r.campaign_id) (phoneCamps.get(phone) ?? phoneCamps.set(phone, new Set()).get(phone)!).add(r.campaign_id);
    phoneDials.set(phone, (phoneDials.get(phone) ?? 0) + 1);
    const t = new Date(r.start_time).toISOString();
    if (!phoneLast.has(phone) || phoneLast.get(phone)! < t) phoneLast.set(phone, t);
    userDials.set(r.user_id, (userDials.get(r.user_id) ?? 0) + 1);
    (userPhones.get(r.user_id) ?? userPhones.set(r.user_id, new Set()).get(r.user_id)!).add(phone);
  }

  // Aktif listelerdeki numaralar
  const listPhoneUsers = new Map<string, Set<string>>();
  const userListPhones = new Map<string, Set<string>>();
  let listContacts = 0;
  for (const camp of listRows.rows) {
    for (const c of camp.contacts || []) {
      const phone = normalizePhone(c.phone || '');
      if (!phone) continue;
      listContacts++;
      (listPhoneUsers.get(phone) ?? listPhoneUsers.set(phone, new Set()).get(phone)!).add(camp.user_id);
      (userListPhones.get(camp.user_id) ?? userListPhones.set(camp.user_id, new Set()).get(camp.user_id)!).add(phone);
    }
  }

  // Atlananlar
  const skipped = new Map<string, { answered: number; dialed: number }>();
  for (const r of skipRows.rows) {
    const s = skipped.get(r.user_id) ?? { answered: 0, dialed: 0 };
    if (/görüşülmüş/.test(r.reason)) s.answered += Number(r.n); else s.dialed += Number(r.n);
    skipped.set(r.user_id, s);
  }

  // Danışman çiftleri
  const pairs = new Map<string, { sharedDialed: number; sharedInLists: number }>();
  const bump = (set: Set<string>, field: 'sharedDialed' | 'sharedInLists') => {
    const ids = [...set];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = pairKey(ids[i], ids[j]);
      const p = pairs.get(k) ?? { sharedDialed: 0, sharedInLists: 0 };
      p[field]++; pairs.set(k, p);
    }
  };
  for (const set of phoneUsers.values()) if (set.size > 1) bump(set, 'sharedDialed');
  for (const set of listPhoneUsers.values()) if (set.size > 1) bump(set, 'sharedInLists');

  const userIds = new Set<string>([...userDials.keys(), ...userListPhones.keys(), ...skipped.keys()]);
  const userRows: OverlapUserRow[] = [...userIds].map(id => {
    const phones = userPhones.get(id) ?? new Set<string>();
    const lp = userListPhones.get(id) ?? new Set<string>();
    let sharedPhones = 0; for (const p of phones) if ((phoneUsers.get(p)?.size ?? 0) > 1) sharedPhones++;
    let listSharedWithOthers = 0, listDialedByOthers = 0;
    for (const p of lp) {
      if ((listPhoneUsers.get(p)?.size ?? 0) > 1) listSharedWithOthers++;
      const du = phoneUsers.get(p);
      if (du && [...du].some(u => u !== id)) listDialedByOthers++;
    }
    const sk = skipped.get(id) ?? { answered: 0, dialed: 0 };
    return {
      userId: id, name: userById.get(id)?.name ?? null, email: userById.get(id)?.email ?? '—',
      dials: userDials.get(id) ?? 0, phones: phones.size, sharedPhones,
      listContacts: lp.size, listSharedWithOthers, listDialedByOthers,
      skippedAnswered: sk.answered, skippedDialed: sk.dialed,
    };
  }).sort((a, b) => (b.sharedPhones + b.listSharedWithOthers + b.listDialedByOthers) - (a.sharedPhones + a.listSharedWithOthers + a.listDialedByOthers) || b.dials - a.dials);

  const pairRows: OverlapPairRow[] = [...pairs.entries()].map(([k, v]) => {
    const [a, b] = k.split('|');
    return { a, b, aName: nameOf(a), bName: nameOf(b), ...v };
  }).sort((x, y) => (y.sharedDialed + y.sharedInLists) - (x.sharedDialed + x.sharedInLists));

  const topPhones: OverlapPhoneRow[] = [...phoneUsers.entries()]
    .filter(([, set]) => set.size > 1)
    .map(([phone, set]) => ({
      phoneMasked: mask(phone), users: [...set].map(nameOf), dials: phoneDials.get(phone) ?? 0,
      campaigns: phoneCamps.get(phone)?.size ?? 0, lastDial: phoneLast.get(phone) ?? '',
    }))
    .sort((a, b) => b.users.length - a.users.length || b.dials - a.dials)
    .slice(0, 50);

  let phonesMultiUser = 0, phonesMultiCampaign = 0, listPhonesMultiUser = 0;
  for (const s of phoneUsers.values()) if (s.size > 1) phonesMultiUser++;
  for (const s of phoneCamps.values()) if (s.size > 1) phonesMultiCampaign++;
  for (const s of listPhoneUsers.values()) if (s.size > 1) listPhonesMultiUser++;
  let skippedAnswered = 0, skippedDialed = 0;
  for (const s of skipped.values()) { skippedAnswered += s.answered; skippedDialed += s.dialed; }

  return {
    days,
    rules: { answeredDays: GLOBAL_ANSWERED_COOLDOWN_DAYS, dialedDays: GLOBAL_DIALED_COOLDOWN_DAYS },
    summary: {
      dials: dialRows.rows.length, phones: phoneUsers.size, phonesMultiUser, phonesMultiCampaign,
      listContacts, listPhonesMultiUser, skippedAnswered, skippedDialed,
    },
    users: userRows,
    pairs: pairRows,
    topPhones,
  };
}
