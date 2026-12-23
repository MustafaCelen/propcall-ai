// KRB modülü HTTP uçları — server.ts'de `app.use('/api/krb', krbRouter)` ile bağlanır.
// Yanıt zarfı ana uygulamayla aynı: { success, data } / { success:false, error }.
import express, { Request, Response, Router } from 'express';
import { requireUserAuth, requireAdmin } from '../auth';
import { importClosings, closingStats, ClosingRow } from './closings';
import { DEFAULT_OFFICE_ID } from './schema';
import { requestOtp, connectWithCode, disconnect, connectionStatus, fetchComparables, normalizeTrPhone, FizbotError } from './fizbot';
import { validateSubject, createSubject, updateSubject, getSubject, listSubjects, comparablesForSubject } from './subjects';
import { degerle, medyan, Emsal, Islem, KonuMulk, MulkTipi, Secenekler } from './kabuller';
import { buildMarketSnapshot } from './index';
import { saveReport, getReport, listReports, getReportByToken, renderReportHtml } from './report';
import pool from '../db';

const jsonLarge = express.json({ limit: '20mb' });
const json = express.json({ limit: '256kb' });
const router = Router();

// SSE yayıncısı server.ts'den enjekte edilir (döngüsel import olmasın). Emsal getirme adımları
// 'krb-progress' olayıyla danışmanın ekranına akar (Mustafa'nın UX isteği: süreç gözlemlenebilir olsun).
type Broadcaster = (userId: string, event: string, data: unknown) => void;
let broadcastFn: Broadcaster = () => {};
export function setKrbBroadcaster(fn: Broadcaster): void { broadcastFn = fn; }

function fail(res: Response, status: number, error: string) { return res.status(status).json({ success: false, error }); }
function handle(res: Response, err: unknown) {
  if (err instanceof FizbotError) {
    const status = err.code === 'quota' ? 429 : err.code === 'not_connected' || err.code === 'token_expired' ? 409 : err.code === 'invalid' ? 400 : 502;
    return res.status(status).json({ success: false, error: err.message, code: err.code });
  }
  return fail(res, 500, (err as Error).message);
}

// ─── Kapanışlar (admin) ──────────────────────────────────────────────────────
// Databank içe aktarımı — tarayıcı xlsx'i satırlara çevirip 300'lük parçalar halinde gönderir (public/krb-admin.html).
router.post('/closings/import', requireAdmin, jsonLarge, async (req: Request, res: Response) => {
  try {
    const rows = (req.body?.rows ?? []) as ClosingRow[];
    if (!Array.isArray(rows) || !rows.length) return fail(res, 400, 'rows boş');
    if (rows.length > 20000) return fail(res, 400, 'Tek seferde en fazla 20.000 satır');
    return res.json({ success: true, data: await importClosings(rows, req.userId!, DEFAULT_OFFICE_ID) });
  } catch (err) { return handle(res, err); }
});

router.get('/closings/stats', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { since, ilce } = req.query as Record<string, string>;
    return res.json({ success: true, data: await closingStats(DEFAULT_OFFICE_ID, { since, ilce }) });
  } catch (err) { return handle(res, err); }
});

// ─── Fizbot bağlantısı (danışman başına, OTP) ────────────────────────────────
router.get('/fizbot/status', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await connectionStatus(req.userId!) }); } catch (err) { return handle(res, err); }
});

router.post('/fizbot/otp', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const phone = normalizeTrPhone(String(req.body?.phone ?? ''));
    const channel = req.body?.channel === 'WHATSAPP' ? 'WHATSAPP' : 'SMS';
    const status = await requestOtp(phone, channel);
    return res.json({ success: true, data: { phone, channel, status } });
  } catch (err) { return handle(res, err); }
});

router.post('/fizbot/connect', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const phone = normalizeTrPhone(String(req.body?.phone ?? ''));
    const code = String(req.body?.code ?? '').trim();
    if (!/^\d{4,8}$/.test(code)) return fail(res, 400, 'Kod 4–8 haneli olmalı');
    return res.json({ success: true, data: await connectWithCode(req.userId!, phone, code) });
  } catch (err) { return handle(res, err); }
});

router.delete('/fizbot', requireUserAuth, async (req: Request, res: Response) => {
  try { await disconnect(req.userId!); return res.json({ success: true, data: { connected: false } }); } catch (err) { return handle(res, err); }
});

// ─── Konu mülk + emsaller ────────────────────────────────────────────────────
router.get('/subjects', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await listSubjects(req.userId!) }); } catch (err) { return handle(res, err); }
});

router.post('/subjects', requireUserAuth, json, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await createSubject(req.userId!, validateSubject(req.body || {})) }); }
  catch (err) { return fail(res, 400, (err as Error).message); }
});

router.get('/subjects/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const s = await getSubject(req.userId!, req.params.id);
    return s ? res.json({ success: true, data: s }) : fail(res, 404, 'Konu mülk bulunamadı');
  } catch (err) { return handle(res, err); }
});

router.put('/subjects/:id', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const s = await updateSubject(req.userId!, req.params.id, validateSubject(req.body || {}));
    return s ? res.json({ success: true, data: s }) : fail(res, 404, 'Konu mülk bulunamadı');
  } catch (err) { return fail(res, 400, (err as Error).message); }
});

// Havuzdaki emsaller (Fizbot'a gitmeden) — alan: çizilen çokgen ya da 600 m.
router.get('/subjects/:id/comparables', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const s = await getSubject(req.userId!, req.params.id);
    if (!s) return fail(res, 404, 'Konu mülk bulunamadı');
    return res.json({ success: true, data: await comparablesForSubject(s) });
  } catch (err) { return handle(res, err); }
});

// Fizbot'tan getir (kota kontrollü, danışmanın kendi hesabı) → havuza yazar, güncel listeyi döner.
router.post('/subjects/:id/comparables/fetch', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const s = await getSubject(req.userId!, req.params.id);
    if (!s) return fail(res, 404, 'Konu mülk bulunamadı');
    const userId = req.userId!;
    const summary = await fetchComparables(userId, { center: { lat: s.lat, lng: s.lng }, polygon: s.search_area }, { netM2: s.net_m2 }, undefined,
      (step, done, total) => broadcastFn(userId, 'krb-progress', { subjectId: s.id, step, done, total }));
    return res.json({ success: true, data: { summary, comparables: await comparablesForSubject(s) } });
  } catch (err) { return handle(res, err); }
});

// ─── Değerleme ───────────────────────────────────────────────────────────────
// "Değerleme kabulleri v1.0" motoru (kabuller.ts, docs/DEGERLEME_KABULLERI_V1.md): havuzdaki
// emsaller (alan içi) → degerle(). Eski motorun (engine.ts) endeks (KFE) düzeltmesi, sinyal
// ağırlıkları, şerefiye, güven harfi ve liste fiyatı üçlüsü belgede YOK — değerleme yolundan
// çıkarıldı. Çapraz referanslar ve piyasa görünümü yalnız bilgilendirmedir, hesabı etkilemez.

// Konu mülkün 'durum' sütunu ('sifir'|'yenilenmis'|'iyi'|'eski') → motorun yapı durumu metni
// (kabuller.yapiDerecesi bu metinleri §4 derecesine çevirir: 0,5 · 1,5 · 2,5 · 4).
const YAPI_DURUMU_ESLEME: Record<string, string> = {
  sifir: 'yeni', yenilenmis: 'yenilenmiş', iyi: 'iyi', eski: 'yenileme gerekiyor',
};

// DB emsali → motor emsali. §1: fiyatı ya da m²'si olmayan ilan listeye alınmaz (m² = brüt; yoksa net × 1,30).
function dbToEmsal(c: any): Emsal | null {
  const m2 = c.brut_m2 ?? (c.net_m2 != null ? Math.round(c.net_m2 * 1.3) : null);
  if (m2 == null || !(m2 > 0) || c.price == null) return null;
  return {
    id: c.id, fiyat: Number(c.price), m2,
    durum: c.tenure === 'rent' ? 'kiralik_ilan' : c.kind === 'sold' ? 'gerceklesen_satis' : 'satilik_ilan',
    tip: c.property_type ?? null, mahalle: c.mahalle ?? null, oda: c.oda ?? null, kat: c.kat ?? null,
    bina_kat_sayisi: c.toplam_kat ?? null, bina_yasi: c.bina_yasi ?? null,
    kaynak: c.portal ?? null, tarih: c.price_date ?? null, devren: c.devren ?? null, link: c.source_url ?? null,
    lat: c.lat ?? null, lng: c.lng ?? null, site: c.site ?? null, asansor: c.asansor ?? null, otopark: c.otopark ?? null,
  };
}

const idDizisi = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.map(String) : undefined);

async function runValuation(s: any, body: any) {
  const pool_ = await comparablesForSubject(s);
  const emsaller = pool_.map(dbToEmsal).filter((e): e is Emsal => e != null);

  const konu: KonuMulk = {
    islem: (s.islem ?? 'satilik') as Islem, tip: (s.tip ?? 'konut') as MulkTipi,
    mahalle: s.mahalle, net_m2: s.net_m2, brut_m2: s.brut_m2,
    alanlar: s.alanlar ?? null, oda: s.oda, kat: s.kat, bina_kat_sayisi: s.toplam_kat,
    bina_yasi: s.bina_yasi, yapi_durumu: s.durum ? YAPI_DURUMU_ESLEME[s.durum] ?? s.durum : null,
    lat: s.lat, lng: s.lng, site: s.site, asansor: s.asansor, otopark: s.otopark,
    duzeltme: s.duzeltme != null ? Number(s.duzeltme) : 0,           // NUMERIC pg'den metin döner
    pazarlik: s.pazarlik != null ? Number(s.pazarlik) : null,        // NULL = §2 varsayılan tablosu
  };

  // Gövde: secim ('kural'|'benzer12'), ortalamaYontemi ('ortalama'|'medyan'), elleSecilen /
  // elleCikarilan (emsal id dizileri). Eski motorun alanları (premiumPct, selectedIds, portals,
  // params, premiumNote…) gelirse kırılmadan yok sayılır.
  const secenekler: Secenekler = {
    simdi: new Date(),
    secim: body?.secim === 'benzer12' ? 'benzer12' : 'kural',
    ortalamaYontemi: body?.ortalamaYontemi === 'medyan' ? 'medyan' : 'ortalama',
    elleSecilen: idDizisi(body?.elleSecilen),
    elleCikarilan: idDizisi(body?.elleCikarilan),
  };
  const degerleme = degerle(konu, emsaller, secenekler);

  // Çapraz referanslar — hesap DIŞI bilgilendirme, motor sonucunu etkilemez.
  const crossChecks: Array<{ name: string; tlM2: number | null }> = [];
  const aktifTl = pool_
    .filter(c => c.kind === 'active' && c.tenure !== 'rent')
    .map(c => { const m2 = c.brut_m2 ?? (c.net_m2 != null ? c.net_m2 * 1.3 : null); return m2 ? Number(c.price) / m2 : null; })
    .filter((v): v is number => v != null);
  const aktifMed = medyan(aktifTl);
  crossChecks.push({ name: 'Alandaki aktif satılık ilan medyanı (₺/m²)', tlM2: aktifMed != null ? Math.round(aktifMed) : null });
  if (s.ilce) {
    const { rows } = await pool.query(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY tl_m2) med, COUNT(tl_m2)::int n FROM krb_closings
      WHERE office_id=$1 AND kind='sale' AND property_type='daire' AND tl_m2 IS NOT NULL AND ilce ILIKE $2 AND sale_month >= (CURRENT_DATE - INTERVAL '6 months')`, [DEFAULT_OFFICE_ID, s.ilce]);
    if (rows[0]?.n >= 5) crossChecks.push({ name: `Ofis kapanışları ${s.ilce} son 6 ay (${rows[0].n} satış)`, tlM2: Math.round(Number(rows[0].med)) });
  }

  return {
    degerleme, konu, crossChecks, comparables: pool_,
    secenekler: {
      secim: secenekler.secim!, ortalamaYontemi: secenekler.ortalamaYontemi!,
      elleSecilen: secenekler.elleSecilen ?? [], elleCikarilan: secenekler.elleCikarilan ?? [],
    },
  };
}

// Değerleme çalıştır (kaydetmeden). Konu alanı eksikse bile emsal eleme listesi döner; o durumda
// degerleme.deger null olur ve uyarılar nedenini söyler (§6 "bilgi eksikse" tablosu).
router.post('/subjects/:id/valuate', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const s = await getSubject(req.userId!, req.params.id);
    if (!s) return fail(res, 404, 'Konu mülk bulunamadı');
    const r = await runValuation(s, req.body || {});
    return res.json({ success: true, data: r });
  } catch (err) { return handle(res, err); }
});

// ─── Raporlar ────────────────────────────────────────────────────────────────
router.post('/subjects/:id/reports', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const s = await getSubject(req.userId!, req.params.id);
    if (!s) return fail(res, 404, 'Konu mülk bulunamadı');
    const r = await runValuation(s, req.body || {});
    // §6: hiç emsal kalmadıysa ya da konu alanı eksikse motor değer yazmaz — rapor kaydedilmez.
    if (r.degerleme.deger == null) return fail(res, 400, 'Değer üretilemedi: ' + (r.degerleme.uyarilar.join(' · ') || 'seçili emsal yok'));
    const market = await buildMarketSnapshot().catch(err => { console.warn('[KRB] piyasa görünümü alınamadı:', (err as Error).message); return null; });
    // inputs: seçenekler + motor girdisi (konu) + çapraz referanslar + emsal anlık görüntüsü; result: motor çıktısı.
    const saved = await saveReport(req.userId!, s, { secenekler: r.secenekler, konu: r.konu, crossChecks: r.crossChecks }, r.degerleme, r.comparables, market);
    return res.json({ success: true, data: { id: saved.id, version: saved.version, shareToken: saved.share_token, viewUrl: `/krb/r/${saved.share_token}` } });
  } catch (err) { return handle(res, err); }
});

router.get('/reports', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await listReports(req.userId!, typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined) }); } catch (err) { return handle(res, err); }
});

router.get('/reports/:id', requireUserAuth, async (req: Request, res: Response) => {
  try { const r = await getReport(req.userId!, req.params.id); return r ? res.json({ success: true, data: r }) : fail(res, 404, 'Rapor bulunamadı'); } catch (err) { return handle(res, err); }
});

// PDF: sahibi indirir (Chromium ile sunucuda üretilir). Paylaşım sayfasındaki "Yazdır / PDF" tarayıcıda kalır.
router.get('/reports/:id/pdf', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const r = await getReport(req.userId!, req.params.id);
    if (!r) return fail(res, 404, 'Rapor bulunamadı');
    const { htmlToPdf } = await import('./pdf');
    const { rows } = await pool.query(`SELECT name, email FROM users WHERE id=$1`, [req.userId!]);
    const pdf = await htmlToPdf(renderReportHtml({ ...r, agent_name: rows[0]?.name ?? null, agent_email: rows[0]?.email ?? null }, { market: await marketFor(r) }));
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="KRB-${r.id}-v${r.version}.pdf"` });
    return res.send(pdf);
  } catch (err) { return handle(res, err); }
});

// Paylaşım görünümü (token ile, oturum gerekmez) — server.ts '/krb/r/:token' bunu çağırır.
export async function renderSharedReport(token: string): Promise<string | null> {
  const r = await getReportByToken(token);
  return r ? renderReportHtml(r, { market: await marketFor(r) }) : null;
}

// Piyasa görünümü raporla dondurulur; piyasa bölümünden önce kaydedilmiş raporlarda render anında hesaplanır.
async function marketFor(r: { inputs: any }) {
  if (r.inputs?.market) return r.inputs.market;
  return buildMarketSnapshot().catch(() => null);
}

export default router;
