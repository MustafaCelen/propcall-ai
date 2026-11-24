// KRB modülü HTTP uçları — server.ts'de `app.use('/api/krb', krbRouter)` ile bağlanır.
// Yanıt zarfı ana uygulamayla aynı: { success, data } / { success:false, error }.
import express, { Request, Response, Router } from 'express';
import { requireUserAuth, requireAdmin } from '../auth';
import { importClosings, closingStats, ClosingRow } from './closings';
import { DEFAULT_OFFICE_ID } from './schema';
import { requestOtp, connectWithCode, disconnect, connectionStatus, fetchComparables, normalizeTrPhone, FizbotError } from './fizbot';
import { validateSubject, createSubject, updateSubject, getSubject, listSubjects, comparablesForSubject } from './subjects';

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

export default router;
