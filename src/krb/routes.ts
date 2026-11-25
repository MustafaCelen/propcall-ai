// KRB modülü HTTP uçları — server.ts'de `app.use('/api/krb', krbRouter)` ile bağlanır.
// Yanıt zarfı ana uygulamayla aynı: { success, data } / { success:false, error }.
import express, { Request, Response, Router } from 'express';
import { requireUserAuth, requireAdmin } from '../auth';
import { importClosings, closingStats, ClosingRow } from './closings';
import { DEFAULT_OFFICE_ID } from './schema';
import { requestOtp, connectWithCode, disconnect, connectionStatus, fetchComparables, normalizeTrPhone, FizbotError } from './fizbot';
import { validateSubject, createSubject, updateSubject, getSubject, listSubjects, comparablesForSubject } from './subjects';
import { valuate, EngineComparable, median, usableM2 } from './engine';
import { getIndexSeries, SERIES_ISTANBUL, buildMarketSnapshot } from './index';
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
// Havuzdaki emsaller (alan içi) + endeks + çapraz referanslar → motor. selectedIds null ise otomatik seçim.
async function runValuation(userId: string, s: any, body: any) {
  const pool_ = await comparablesForSubject(s);
  const portals = Array.isArray(body?.portals) && body.portals.length ? new Set<string>(body.portals.map(String)) : null;
  const comps: EngineComparable[] = pool_
    .filter(c => !portals || !c.portal_id || portals.has(String(c.portal_id)))
    .map(c => ({ id: c.id, kind: c.kind, lat: c.lat, lng: c.lng, mahalle: c.mahalle, net_m2: c.net_m2, brut_m2: c.brut_m2, oda: c.oda, kat: c.kat, toplam_kat: c.toplam_kat,
      bina_yasi: c.bina_yasi, asansor: c.asansor, otopark: c.otopark, site: c.site, price: Number(c.price), first_price: c.first_price != null ? Number(c.first_price) : null,
      price_date: typeof c.price_date === 'string' ? c.price_date : new Date(c.price_date).toISOString(), days_on_market: c.days_on_market,
      fz_pricing_ratio_pct: c.fz_pricing_ratio_pct != null ? Number(c.fz_pricing_ratio_pct) : null, fz_price_change_pct: c.fz_price_change_pct != null ? Number(c.fz_price_change_pct) : null }));
  const index = await getIndexSeries(SERIES_ISTANBUL);
  const crossRefs: Array<{ name: string; tlM2: number | null }> = [];
  const activeTl = comps.filter(c => c.kind === 'active').map(c => { const m2 = usableM2(c); return m2 ? c.price / m2 : null; }).filter((v): v is number => v != null);
  crossRefs.push({ name: 'Alandaki aktif ilan medyanı (₺/m²)', tlM2: median(activeTl) });
  if (s.ilce) {
    const { rows } = await pool.query(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY tl_m2) med, COUNT(tl_m2)::int n FROM krb_closings
      WHERE office_id=$1 AND kind='sale' AND property_type='daire' AND tl_m2 IS NOT NULL AND ilce ILIKE $2 AND sale_month >= (CURRENT_DATE - INTERVAL '6 months')`, [DEFAULT_OFFICE_ID, s.ilce]);
    if (rows[0]?.n >= 5) crossRefs.push({ name: `Ofis kapanışları ${s.ilce} son 6 ay (${rows[0].n} satış)`, tlM2: Math.round(Number(rows[0].med)) });
  }
  const premium = Number(body?.premiumPct ?? 0);
  const premiumPct = Number.isFinite(premium) ? Math.max(-0.3, Math.min(0.3, premium)) : 0;
  const selectedIds = Array.isArray(body?.selectedIds) ? body.selectedIds.map(String) : null;
  const valuation = valuate(
    { lat: s.lat, lng: s.lng, net_m2: s.net_m2, mahalle: s.mahalle, oda: s.oda, kat: s.kat, toplam_kat: s.toplam_kat, bina_yasi: s.bina_yasi, asansor: s.asansor, otopark: s.otopark, site: s.site, cephe: s.cephe },
    comps, { selectedIds, premiumPct, index, crossRefs, params: body?.params && typeof body.params === 'object' ? body.params : undefined });
  return { valuation, indexAvailable: !!index, comparables: pool_, inputs: { selectedIds: selectedIds ?? valuation.comps.filter(c => c.selected).map(c => c.id), premiumPct, premiumNote: typeof body?.premiumNote === 'string' ? body.premiumNote.slice(0, 500) : '', portals: portals ? [...portals] : null } };
}

// Havuzdaki emsaller (alan içi) + endeks + çapraz referanslar → motor. selectedIds null ise otomatik seçim.
router.post('/subjects/:id/valuate', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const s = await getSubject(req.userId!, req.params.id);
    if (!s) return fail(res, 404, 'Konu mülk bulunamadı');
    if (!s.net_m2) return fail(res, 400, 'Konu mülkün net m² değeri gerekli');
    const r = await runValuation(req.userId!, s, req.body || {});
    return res.json({ success: true, data: { valuation: r.valuation, indexAvailable: r.indexAvailable, comparables: r.comparables } });
  } catch (err) { return handle(res, err); }
});

// ─── Raporlar ────────────────────────────────────────────────────────────────
router.post('/subjects/:id/reports', requireUserAuth, json, async (req: Request, res: Response) => {
  try {
    const s = await getSubject(req.userId!, req.params.id);
    if (!s) return fail(res, 404, 'Konu mülk bulunamadı');
    if (!s.net_m2) return fail(res, 400, 'Konu mülkün net m² değeri gerekli');
    const r = await runValuation(req.userId!, s, req.body || {});
    if (!r.valuation.value) return fail(res, 400, 'Değer üretilemedi: en az 3 kullanılabilir emsal gerekli');
    const market = await buildMarketSnapshot().catch(err => { console.warn('[KRB] piyasa görünümü alınamadı:', (err as Error).message); return null; });
    const saved = await saveReport(req.userId!, s, r.inputs, r.valuation, r.comparables, market);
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
