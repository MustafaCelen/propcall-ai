// KRB — Fizbot emsal adaptörü. Danışmanın KENDİ Fizbot hesabıyla, rapor anında, insan ölçeğinde
// emsal araması yapar (docs/FIZBOT_ADAPTOR_NOTLARI.md, plan §9). Toplu/gizli çekme YOKTUR:
//   - rapor başına en fazla MAX_LISTINGS ilan, çağrılar arası bekleme, günde DAILY_FETCH_LIMIT getirme
//   - Fizbot sözleşmesi otomatik erişimi yasaklıyor olabilir; hesap riski danışmanın kendi hesabındadır
//     ve bu, Mustafa'nın bilinçli kararıdır (2026-11-24). Kurumsal API görüşmesi paralel yürür.
// Kişisel veri: ilan sahibi/emlakçı ad-telefonları SORGULANMAZ (fizbot.queries.ts'den çıkarıldı);
// yanıtta gelse bile saklanmaz (sanitizeRaw).
import crypto from 'crypto';
import pool from '../db';
import { encryptSecret, decryptSecret } from '../crypto';
import { FIZBOT_QUERIES, FIZBOT_APP_HEADERS } from './fizbot.queries';
import { Bounds, GeoPolygon, LatLng, boundsAround, boundsOfPolygon, haversineMeters, pointInPolygon } from './geo';
import { DEFAULT_OFFICE_ID } from './schema';

const ENDPOINT = 'https://zeus.fizbot.net/graphql';
export const MAX_LISTINGS = 150;        // rapor başına Fizbot'tan hızlı görünümle alınacak en fazla ilan (4 toplu çağrı)
export const DAILY_FETCH_LIMIT = 20;    // danışman başına günlük getirme
const DETAIL_LIMIT = 40;                // tam detay + geçmiş çekilecek en fazla ilan (m²'ye en yakınlar önce)
// Mustafa 2026-11-25: "sayıyı artırmak lazım, sonradan eleme yapacağız" → hızlı görünümden gelen
// tüm uygun ilanlar 'quick' düzeyinde havuza yazılır (fiyat, m², oda, kat, Fizbot rekabet verileri),
// detay bütçesi (kat/toplam kat, yaş, net/brüt, fiyat geçmişi) en yakın 40'a harcanır.
const DELAY_MS = [800, 1500];           // çağrılar arası bekleme aralığı
const PASSIVE_MONTHS = 12;              // pasif ilan: son 12 ayda yayından kalkanlar
const DEFAULT_RADIUS_M = 600;
const TYPE_DAIRE = 80001;
const TENURE_SALE = '10001';
// Fizbot kaynak (portal) sözlüğü — GET_COUNTRY_SOURCES. Varsayılan yalnızca Sahibinden (Mustafa'nın
// kararı 2026-11-24: diğer portallar aynı ilanın kopyası, havuzu şişirip tekilleştirmeyi zorlaştırır).
export const PORTAL_SAHIBINDEN = '40001';
export const PORTAL_HEPSIEMLAK = '40002';
export const DEFAULT_PORTALS = [PORTAL_SAHIBINDEN];

export class FizbotError extends Error {
  constructor(message: string, public code: 'not_connected' | 'token_expired' | 'quota' | 'remote' | 'invalid') { super(message); }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const jitter = () => DELAY_MS[0] + Math.random() * (DELAY_MS[1] - DELAY_MS[0]);

type OpName = keyof typeof FIZBOT_QUERIES;

async function gql<T = any>(op: OpName, variables: Record<string, unknown>, token: string | null): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json', ...FIZBOT_APP_HEADERS,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ operationName: op, variables, query: FIZBOT_QUERIES[op] }),
  });
  if (res.status === 401 || res.status === 403) throw new FizbotError('Fizbot oturumu geçersiz — yeniden bağlanın', 'token_expired');
  if (!res.ok) throw new FizbotError(`Fizbot ${op} HTTP ${res.status}`, 'remote');
  const json = await res.json() as { data?: T; errors?: Array<{ message: string; extensions?: { category?: string } }> };
  if (json.errors?.length) {
    const msg = json.errors.map(e => e.message).join('; ');
    // Teşhis için (2026-12-29: Karat'ta OTP SMS'i geldiği hâlde ekran ilerlemiyordu). Jeton/kişisel veri yok.
    console.warn(`[krb/fizbot] ${op} errors:`, JSON.stringify(json.errors).slice(0, 600));
    if (/unauthenticated|unauthorized|token/i.test(msg)) throw new FizbotError('Fizbot oturumu geçersiz — yeniden bağlanın', 'token_expired');
    throw new FizbotError(`Fizbot ${op}: ${msg}`, 'remote');
  }
  return json.data as T;
}

// ─── Bağlantı (OTP) ──────────────────────────────────────────────────────────

export function normalizeTrPhone(raw: string): string {
  const d = (raw || '').replace(/\D/g, '');
  if (d.length === 10 && d.startsWith('5')) return '+90' + d;
  if (d.length === 11 && d.startsWith('05')) return '+9' + d;
  if (d.length === 12 && d.startsWith('905')) return '+' + d;
  throw new FizbotError('Telefon numarası 5xx xxx xx xx biçiminde olmalı', 'invalid');
}

export async function requestOtp(phone: string, channel: 'SMS' | 'WHATSAPP'): Promise<string> {
  const data = await gql<{ forgotPasswordOTP: { status: string; message: string } }>('RETRIEVE_ONE_TIME_PASSWORD', { channel, cell_phone: phone }, null);
  const r = data?.forgotPasswordOTP;
  console.log(`[krb/fizbot] OTP ${channel} → status=${r?.status ?? '?'} message=${JSON.stringify(r?.message ?? '')}`);
  return r?.status || 'SENT';
}

interface LoginResult { access_token: string; refresh_token?: string; expires_in?: number; user?: { id?: string; full_name?: string } }

export async function connectWithCode(userId: string, phone: string, code: string): Promise<{ label: string; expiresAt: Date }> {
  const data = await gql<{ login: LoginResult }>('LOGIN_MUTATION', { cell_phone: phone, password: code }, null);
  const login = data.login;
  if (!login?.access_token) throw new FizbotError('Fizbot kod doğrulaması başarısız', 'invalid');
  const expiresAt = new Date(Date.now() + (login.expires_in ?? 30 * 86400) * 1000);
  let label = login.user?.full_name || '';
  let remoteId = login.user?.id || null;
  try {
    const me = await gql<{ me: { id: string; full_name?: string; office?: { name?: string } } }>('CURRENT_USER_QUERY', {}, login.access_token);
    if (me.me) { remoteId = me.me.id; label = [me.me.full_name, me.me.office?.name].filter(Boolean).join(' · ') || label; }
  } catch { /* etiket için; başarısız olsa da bağlantı geçerli */ }
  await pool.query(
    `INSERT INTO krb_source_tokens (user_id, source, access_token_enc, refresh_token_enc, expires_at, remote_user_id, remote_label, connected_at)
     VALUES ($1,'fizbot',$2,$3,$4,$5,$6,NOW())
     ON CONFLICT (user_id, source) DO UPDATE SET access_token_enc=EXCLUDED.access_token_enc, refresh_token_enc=EXCLUDED.refresh_token_enc,
       expires_at=EXCLUDED.expires_at, remote_user_id=EXCLUDED.remote_user_id, remote_label=EXCLUDED.remote_label, connected_at=NOW()`,
    [userId, encryptSecret(login.access_token), login.refresh_token ? encryptSecret(login.refresh_token) : null, expiresAt, remoteId, label],
  );
  return { label, expiresAt };
}

export async function disconnect(userId: string): Promise<void> {
  await pool.query(`DELETE FROM krb_source_tokens WHERE user_id=$1 AND source='fizbot'`, [userId]);
}

export interface ConnectionStatus { connected: boolean; label?: string; expiresAt?: string; dailyFetches?: number; dailyLimit: number }

export async function connectionStatus(userId: string): Promise<ConnectionStatus> {
  const { rows } = await pool.query(`SELECT remote_label, expires_at, daily_fetches, daily_fetches_on FROM krb_source_tokens WHERE user_id=$1 AND source='fizbot'`, [userId]);
  if (!rows.length) return { connected: false, dailyLimit: DAILY_FETCH_LIMIT };
  const r = rows[0];
  const today = new Date().toISOString().slice(0, 10);
  const used = r.daily_fetches_on && new Date(r.daily_fetches_on).toISOString().slice(0, 10) === today ? r.daily_fetches : 0;
  return { connected: !r.expires_at || new Date(r.expires_at) > new Date(), label: r.remote_label, expiresAt: r.expires_at, dailyFetches: used, dailyLimit: DAILY_FETCH_LIMIT };
}

async function tokenFor(userId: string): Promise<string> {
  const { rows } = await pool.query(`SELECT access_token_enc, expires_at FROM krb_source_tokens WHERE user_id=$1 AND source='fizbot'`, [userId]);
  if (!rows.length) throw new FizbotError('Fizbot hesabı bağlı değil (Ayarlarım → Fizbot)', 'not_connected');
  if (rows[0].expires_at && new Date(rows[0].expires_at) <= new Date()) throw new FizbotError('Fizbot oturumunun süresi doldu — yeniden bağlanın', 'token_expired');
  return decryptSecret(rows[0].access_token_enc);
}

// Günlük kota: aynı gün sayacı artır, limit aşılırsa reddet.
async function consumeQuota(userId: string): Promise<void> {
  const { rows } = await pool.query(
    `UPDATE krb_source_tokens
        SET daily_fetches = CASE WHEN daily_fetches_on = CURRENT_DATE THEN daily_fetches + 1 ELSE 1 END,
            daily_fetches_on = CURRENT_DATE
      WHERE user_id=$1 AND source='fizbot' RETURNING daily_fetches`, [userId]);
  if (!rows.length) throw new FizbotError('Fizbot hesabı bağlı değil', 'not_connected');
  if (rows[0].daily_fetches > DAILY_FETCH_LIMIT) throw new FizbotError(`Günlük Fizbot getirme sınırı (${DAILY_FETCH_LIMIT}) doldu — havuzdaki emsallerle devam edin`, 'quota');
}

// ─── Sorgular ────────────────────────────────────────────────────────────────

interface IdNode { id: number; latitude: number; longitude: number; tenure?: { id: string } }

async function searchIds(token: string, bounds: Bounds, status: 'ACTIVE' | 'EXPIRED'): Promise<IdNode[]> {
  const filter: Record<string, unknown> = { bounds, status };
  if (status === 'EXPIRED') {
    const max = new Date(), min = new Date(); min.setMonth(min.getMonth() - PASSIVE_MONTHS);
    const f = (d: Date) => d.toISOString().slice(0, 10) + ' 00:00:00';
    filter.expired_at = { min: f(min), max: f(max) };
  }
  const data = await gql<{ listingDiscoverySearch: { edges: Array<{ node: IdNode }> } }>('LISTING_DISCOVERY_SEARCH',
    { page: 1, first: 1500, pagination: 'SIMPLE', filter }, token);
  return (data.listingDiscoverySearch?.edges || []).map(e => e.node);
}

interface QuickNode {
  id: number; area: number | null; floor: number | null; room: number | null; livingroom: number | null; price_converted: number | null;
  days_on_market: number | null; unpublished_at: string | null; county: string | null; district: string | null; latitude: number; longitude: number;
  tenure?: { id: string }; type?: { id: string; value?: string }; source?: { id?: string; value?: string }; meta?: { url?: string };
  // Fizbot rekabet verileri: fiyat oranı (benzerlerine göre pahalı/ucuz, ör. 'HIGH' +0.34), benzerler arası sıra,
  // taze/yorgun benzer sayısı, ilk fiyata göre değişim, m² fiyatı.
  pricing_ratio?: string | null; pricing_ratio_percentage?: number | null; similars_position?: number | null;
  cnt_similars_fresh?: number | null; cnt_similars_tired?: number | null; price_change_percentage?: number | null; m2_price_converted?: number | null;
}

async function quickView(token: string, ids: number[]): Promise<QuickNode[]> {
  const out: QuickNode[] = [];
  for (let i = 0; i < ids.length; i += 40) {
    if (i) await sleep(jitter());
    const data = await gql<{ listingDiscoverySearch: { edges: Array<{ node: QuickNode }> } }>('GET_LISTING_DETAIL_QUICK_VIEW', { listingIds: ids.slice(i, i + 40) }, token);
    out.push(...(data.listingDiscoverySearch?.edges || []).map(e => e.node));
  }
  return out;
}

interface DetailNode {
  id: string; price: number; area: number | null; net_area: number | null; gross_area: number | null; room_count: number | null;
  living_room_count: number | null; floor: number | null; total_floor: number | null; age: number | null; construction_year: number | null;
  latitude: number; longitude: number; published_at: string | null; unpublished_at: string | null; status: string | null;
  county: string | null; district: string | null; source: string | null; source_listing_no?: string | null;
  listingMeta?: { url?: string | null } | null; analytics?: Array<Record<string, unknown>>;
}

async function detail(token: string, id: number): Promise<DetailNode | null> {
  const data = await gql<{ listing: DetailNode | null }>('VIEW_LISTING_DETAIL', {
    id, withListingMapUrl: false, withListingDuplicatesList: false, withSimilarsExpired: false, withSimilarsFresh: false, withSimilarsTired: false,
    withReturnOfInvestment: false, withTransaction: false, duplicatesFirst: 1, duplicatesPage: 1, withListingPublicationHistory: false,
    withListingAnalytics: true, withListingUser: false, withListingImages: false, withListingMeta: true, withListingTags: false,
    withListingViews: false, withListingActions: false, withListingNotes: false, withListingReminders: false, withListingDuplicates: false,
  }, token);
  return data.listing;
}

interface HistoryRow { type: 'PRICE' | 'PUBLISH' | 'UNPUBLISH' | string; old_value: string | null; new_value: string | null; price: number | null; created_at: string }

async function history(token: string, id: number): Promise<HistoryRow[]> {
  const data = await gql<{ listing_history: HistoryRow[] }>('VIEW_LISTING_HISTORY', { id: String(id) }, token);
  return data.listing_history || [];
}

// ─── Emsal getirme ───────────────────────────────────────────────────────────

export interface FetchArea { center: LatLng; polygon?: GeoPolygon | null; radiusM?: number }
export interface FetchFilter { netM2?: number | null; m2TolerancePct?: number; portals?: string[] | null }
export interface FetchSummary { searched: { active: number; passive: number }; inArea: number; shortlisted: number; skippedPortal: number; detailed: number; upserted: number; skippedQuota?: boolean }

function sanitizeRaw(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(sanitizeRaw);
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (/^contact_(full_name|office_name|phone)/.test(k) || k === 'users' || k === 'my_calls' || k === 'images' || k === 'listingImages' || k === '__typename') continue;
      out[k] = sanitizeRaw(v);
    }
    return out;
  }
  return obj;
}

const toDate = (s: string | null | undefined): string | null => (s ? s.slice(0, 10) : null);

export type ProgressFn = (step: string, done: number, total: number) => void;

export async function fetchComparables(userId: string, area: FetchArea, filter: FetchFilter = {}, officeId = DEFAULT_OFFICE_ID, onProgress: ProgressFn = () => {}): Promise<FetchSummary> {
  const token = await tokenFor(userId);
  await consumeQuota(userId);
  onProgress('Fizbot\'ta aktif ilanlar aranıyor', 0, 4);
  const bounds = area.polygon ? boundsOfPolygon(area.polygon) : boundsAround(area.center, area.radiusM ?? DEFAULT_RADIUS_M);
  const inArea = (p: LatLng) => area.polygon ? pointInPolygon(p, area.polygon) : haversineMeters(p, area.center) <= (area.radiusM ?? DEFAULT_RADIUS_M);

  const active = await searchIds(token, bounds, 'ACTIVE');
  onProgress('Yayından kalkmış ilanlar aranıyor', 1, 4);
  await sleep(jitter());
  const passive = await searchIds(token, bounds, 'EXPIRED');
  onProgress('Alandaki ilanların özeti alınıyor', 2, 4);
  const kindOf = new Map<number, 'active' | 'passive'>();
  for (const n of active) kindOf.set(n.id, 'active');
  for (const n of passive) if (!kindOf.has(n.id)) kindOf.set(n.id, 'passive');

  const candidates = [...active, ...passive]
    .filter(n => (!n.tenure || n.tenure.id === TENURE_SALE) && inArea({ lat: n.latitude, lng: n.longitude }))
    .map(n => ({ id: n.id, dist: haversineMeters({ lat: n.latitude, lng: n.longitude }, area.center) }))
    .sort((a, b) => a.dist - b.dist);
  const uniqueIds = [...new Set(candidates.map(c => c.id))].slice(0, MAX_LISTINGS);

  await sleep(jitter());
  const quick = uniqueIds.length ? await quickView(token, uniqueIds) : [];
  const tol = (filter.m2TolerancePct ?? 20) / 100;
  const m2ok = (a: number | null) => !filter.netM2 || !a ? true : a >= filter.netM2 * (1 - tol) * 0.95 && a <= filter.netM2 * (1 + tol) * 1.15; // brüt olabilir, gevşek
  const portals = new Set(filter.portals && filter.portals.length ? filter.portals : DEFAULT_PORTALS);
  const typeOk = quick.filter(q => (!q.type || Number(q.type.id) === TYPE_DAIRE) && (!q.tenure || q.tenure.id === TENURE_SALE) && m2ok(q.area));
  // Portal filtresi detaydan ÖNCE: kopya ilanlara detay bütçesi harcanmaz.
  const portalOk = typeOk.filter(q => !q.source?.id || portals.has(String(q.source.id)));
  const skippedPortal = typeOk.length - portalOk.length;
  // Detay önceliği: m²'ye yakınlık, sonra mesafe. Geri kalanı 'quick' düzeyinde yine havuza girer.
  const distOf = new Map(candidates.map(c => [c.id, c.dist]));
  const m2Gap = (q: QuickNode) => (filter.netM2 && q.area ? Math.abs(q.area - filter.netM2) / filter.netM2 : 1);
  const shortlisted = [...portalOk].sort((a, b) => m2Gap(a) - m2Gap(b) || (distOf.get(a.id) ?? 0) - (distOf.get(b.id) ?? 0));
  const detailSet = new Set(shortlisted.slice(0, DETAIL_LIMIT).map(q => q.id));

  let upserted = 0, detailed = 0;
  for (const [i, q] of shortlisted.entries()) {
    const full = detailSet.has(q.id);
    if (full) onProgress(`İlan detayları alınıyor (${i + 1}/${Math.min(DETAIL_LIMIT, shortlisted.length)})`, 3, 4);
    let d: DetailNode | null = null, h: HistoryRow[] = [];
    if (full) {
      await sleep(jitter());
      try { d = await detail(token, q.id); detailed++; } catch (err) { console.warn('[KRB/Fizbot] detay alınamadı', q.id, (err as Error).message); }
    }
    const kind = kindOf.get(q.id) ?? (q.unpublished_at ? 'passive' : 'active');
    if (full && kind === 'passive') { try { await sleep(jitter()); h = await history(token, q.id); } catch { /* geçmiş yoksa unpublished_at ile devam */ } }
    const lastPriceChange = h.filter(x => x.type === 'PRICE').sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const unpub = h.filter(x => x.type === 'UNPUBLISH').sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const price = (lastPriceChange?.new_value ? Number(lastPriceChange.new_value) : null) ?? d?.price ?? q.price_converted;
    if (!price) continue;
    const priceDate = kind === 'passive'
      ? toDate(unpub?.created_at) ?? toDate(d?.unpublished_at) ?? toDate(q.unpublished_at) ?? new Date().toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const firstPrice = (d?.analytics?.[0] as { first_price?: number } | undefined)?.first_price ?? null;
    const url = d?.listingMeta?.url ?? q.meta?.url ?? null;
    const raw = sanitizeRaw({ quick: q, detail: d ? { ...d, listingMeta: undefined } : null, history: h });
    await pool.query(
      `INSERT INTO krb_comparables (id, office_id, source, source_ref, kind, tenure, property_type, lat, lng, ilce, mahalle, net_m2, brut_m2, oda, kat,
         toplam_kat, bina_yasi, price, first_price, price_date, published_at, unpublished_at, days_on_market, source_url, fetched_at, raw, portal, portal_id,
         detail_level, fz_pricing_ratio, fz_pricing_ratio_pct, fz_similars_position, fz_similars_fresh, fz_similars_tired, fz_price_change_pct)
       VALUES ($1,$2,'fizbot',$3,$4,'sale','daire',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW(),$22,$23,$24,$25,$26,$27,$28,$29,$30,$31)
       ON CONFLICT (office_id, source, source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET
         detail_level=CASE WHEN EXCLUDED.detail_level='full' OR krb_comparables.detail_level='full' THEN 'full' ELSE 'quick' END,
         fz_pricing_ratio=COALESCE(EXCLUDED.fz_pricing_ratio, krb_comparables.fz_pricing_ratio), fz_pricing_ratio_pct=COALESCE(EXCLUDED.fz_pricing_ratio_pct, krb_comparables.fz_pricing_ratio_pct),
         fz_similars_position=COALESCE(EXCLUDED.fz_similars_position, krb_comparables.fz_similars_position), fz_similars_fresh=COALESCE(EXCLUDED.fz_similars_fresh, krb_comparables.fz_similars_fresh),
         fz_similars_tired=COALESCE(EXCLUDED.fz_similars_tired, krb_comparables.fz_similars_tired), fz_price_change_pct=COALESCE(EXCLUDED.fz_price_change_pct, krb_comparables.fz_price_change_pct),
         portal=COALESCE(EXCLUDED.portal, krb_comparables.portal), portal_id=COALESCE(EXCLUDED.portal_id, krb_comparables.portal_id),
         kind=EXCLUDED.kind, net_m2=COALESCE(EXCLUDED.net_m2, krb_comparables.net_m2), brut_m2=COALESCE(EXCLUDED.brut_m2, krb_comparables.brut_m2),
         oda=COALESCE(EXCLUDED.oda, krb_comparables.oda), kat=COALESCE(EXCLUDED.kat, krb_comparables.kat), toplam_kat=COALESCE(EXCLUDED.toplam_kat, krb_comparables.toplam_kat),
         bina_yasi=COALESCE(EXCLUDED.bina_yasi, krb_comparables.bina_yasi), price=EXCLUDED.price, first_price=COALESCE(EXCLUDED.first_price, krb_comparables.first_price),
         price_date=EXCLUDED.price_date, unpublished_at=EXCLUDED.unpublished_at, days_on_market=COALESCE(EXCLUDED.days_on_market, krb_comparables.days_on_market), source_url=COALESCE(EXCLUDED.source_url, krb_comparables.source_url),
         fetched_at=NOW(), raw=CASE WHEN EXCLUDED.detail_level='quick' AND krb_comparables.detail_level='full' THEN krb_comparables.raw ELSE EXCLUDED.raw END`,
      ['cmp_' + crypto.createHash('sha1').update(`fizbot:${q.id}`).digest('hex').slice(0, 20), officeId, String(q.id), kind,
       d?.latitude ?? q.latitude, d?.longitude ?? q.longitude, d?.county ?? q.county, d?.district ?? q.district,
       d?.net_area ?? null, d?.gross_area ?? d?.area ?? q.area ?? null,
       d && d.room_count != null ? `${d.room_count}+${d.living_room_count ?? 1}` : (q.room != null ? `${q.room}+${q.livingroom ?? 1}` : null),
       d?.floor != null ? String(d.floor) : (q.floor != null ? String(q.floor) : null), d?.total_floor ?? null,
       d?.age ?? (d?.construction_year ? new Date().getFullYear() - d.construction_year : null),
       price, firstPrice, priceDate, toDate(d?.published_at), toDate(d?.unpublished_at) ?? toDate(q.unpublished_at), q.days_on_market ?? null, url, JSON.stringify(raw),
       d?.source ?? q.source?.value ?? null, q.source?.id != null ? String(q.source.id) : null,
       full && d ? 'full' : 'quick', q.pricing_ratio ?? null, q.pricing_ratio_percentage ?? null, q.similars_position ?? null,
       q.cnt_similars_fresh ?? null, q.cnt_similars_tired ?? null, q.price_change_percentage ?? null],
    );
    upserted++;
  }
  onProgress('Tamamlandı', 4, 4);
  return { searched: { active: active.length, passive: passive.length }, inArea: candidates.length, shortlisted: shortlisted.length, skippedPortal, detailed, upserted };
}
