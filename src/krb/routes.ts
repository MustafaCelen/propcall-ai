// KRB modülü HTTP uçları — server.ts'de `app.use('/api/krb', krbRouter)` ile bağlanır.
// Yanıt zarfı ana uygulamayla aynı: { success, data } / { success:false, error }.
import express, { Request, Response, Router } from 'express';
import { requireUserAuth, requireAdmin } from '../auth';
import { importClosings, closingStats, ClosingRow } from './closings';
import { DEFAULT_OFFICE_ID } from './schema';

const jsonLarge = express.json({ limit: '20mb' });
const router = Router();

function fail(res: Response, status: number, error: string) { return res.status(status).json({ success: false, error }); }

// Databank içe aktarımı — tarayıcı xlsx'i satırlara çevirip JSON gönderir (bkz. public/krb-admin.js).
router.post('/closings/import', requireAdmin, jsonLarge, async (req: Request, res: Response) => {
  try {
    const rows = (req.body?.rows ?? []) as ClosingRow[];
    if (!Array.isArray(rows) || !rows.length) return fail(res, 400, 'rows boş');
    if (rows.length > 20000) return fail(res, 400, 'Tek seferde en fazla 20.000 satır');
    const summary = await importClosings(rows, req.userId!, DEFAULT_OFFICE_ID);
    return res.json({ success: true, data: summary });
  } catch (err) { return fail(res, 500, (err as Error).message); }
});

router.get('/closings/stats', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { since, ilce } = req.query as Record<string, string>;
    return res.json({ success: true, data: await closingStats(DEFAULT_OFFICE_ID, { since, ilce }) });
  } catch (err) { return fail(res, 500, (err as Error).message); }
});

export default router;
