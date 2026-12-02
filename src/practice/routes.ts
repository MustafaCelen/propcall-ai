// Pratik Yap (kitapçık senaryoları) HTTP uçları + webhook sonrası değerlendirme.
// server.ts: app.use('/api/practice', practiceRouter); end-of-call-report'ta pratik aramalar için
// generateSummaryForCall yerine evaluatePracticeCall çağrılır; sonuç SSE 'practice-evaluated' ile gider.
import crypto from 'crypto';
import express, { Request, Response, Router } from 'express';
import pool from '../db';
import { requireUserAuth, requireAdmin } from '../auth';
import { readCall, getCallOwnerUserId } from '../calls';
import { getUserAnthropicKey } from '../users';
import { PRACTICE_SCENARIOS, getPracticeScenario, supportsObjectionStart } from './scenarios';
import { evaluateTranscript, JUDGE_MODEL } from './eval';
import { SECTION_LABEL, SECTION_WEIGHT, type PracticeScenario, type PracticeSection } from './types';

const router = Router();
const json = express.json({ limit: '1mb' });
type Broadcaster = (userId: string, event: string, data: unknown) => void;
let broadcastFn: Broadcaster = () => {};
export function setPracticeBroadcaster(fn: Broadcaster): void { broadcastFn = fn; }

// Hakem anahtarı: ofis anahtarı (PRACTICE_JUDGE_API_KEY → DEFAULT_ANTHROPIC_API_KEY), yoksa danışmanın kendi anahtarı.
async function judgeKeyFor(userId: string): Promise<string> {
  const office = process.env.PRACTICE_JUDGE_API_KEY?.trim() || process.env.DEFAULT_ANTHROPIC_API_KEY?.trim();
  if (office) return office;
  const own = await getUserAnthropicKey(userId);
  if (!own) throw new Error('Hakem için Anthropic anahtarı yok (PRACTICE_JUDGE_API_KEY tanımlı değil, danışman anahtarı da boş)');
  return own;
}

// Danışmana gösterilen senaryo görünümü: persona promptu ve adım intent'leri/fact'leri GİZLİ (rubrik sızıntısı).
function publicScenario(s: PracticeScenario) {
  return {
    id: s.id, book_ref: s.book_ref, section: s.section, section_label: SECTION_LABEL[s.section], title: s.title, objection: s.objection,
    briefing: s.briefing, book_excerpt: s.book_excerpt, sort_order: s.sort_order,
    supports_objection_start: supportsObjectionStart(s),
    steps: s.rubric.steps.map(st => ({ key: st.key, label: st.label, required: st.required })),
    forbidden: s.rubric.forbidden.map(f => ({ key: f.key, label: f.label, severity: f.severity })),
    pass_threshold: s.rubric.pass_threshold,
  };
}

// Danışmanın senaryo bazlı durumu: son 3 ortalaması, deneme sayısı, son puan, geçti mi.
async function userScenarioStats(userId: string) {
  const { rows } = await pool.query(
    `SELECT scenario_id, score, passed, created_at FROM practice_evaluations WHERE user_id=$1 AND status='scored' ORDER BY created_at DESC`, [userId]);
  const by: Record<string, { attempts: number; last: number | null; lastPassed: boolean | null; avg3: number | null; trend: number[] }> = {};
  for (const r of rows) {
    const b = by[r.scenario_id] ||= { attempts: 0, last: null, lastPassed: null, avg3: null, trend: [] };
    b.attempts++;
    if (b.last == null) { b.last = Number(r.score); b.lastPassed = r.passed; }
    if (b.trend.length < 8) b.trend.unshift(Number(r.score));
  }
  for (const b of Object.values(by)) { const l3 = b.trend.slice(-3); b.avg3 = l3.length ? Math.round(l3.reduce((a, c) => a + c, 0) / l3.length) : null; }
  return by;
}

function overall(stats: Awaited<ReturnType<typeof userScenarioStats>>) {
  let num = 0, den = 0, tried = 0;
  for (const s of PRACTICE_SCENARIOS) { const b = stats[s.id]; if (!b || b.avg3 == null) continue; tried++; const w = SECTION_WEIGHT[s.section]; num += b.avg3 * w; den += w; }
  return { compliance: den ? Math.round(num / den) : null, coverage: tried, total: PRACTICE_SCENARIOS.length, provisional: tried < PRACTICE_SCENARIOS.length / 2 };
}

router.get('/scenarios', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const stats = await userScenarioStats(req.userId!);
    const scenarios = [...PRACTICE_SCENARIOS].sort((a, b) => a.sort_order - b.sort_order).map(s => ({ ...publicScenario(s), stats: stats[s.id] || null }));
    const sections = (Object.keys(SECTION_LABEL) as PracticeSection[]).map(k => {
      const ids = PRACTICE_SCENARIOS.filter(s => s.section === k).map(s => s.id);
      const vals = ids.map(id => stats[id]?.avg3).filter((v): v is number => v != null);
      return { key: k, label: SECTION_LABEL[k], count: ids.length, tried: vals.length, avg: vals.length ? Math.round(vals.reduce((a, c) => a + c, 0) / vals.length) : null };
    });
    return res.json({ success: true, data: { scenarios, sections, overall: overall(stats), judgeModel: JUDGE_MODEL, free: true } });
  } catch (err) { return res.status(500).json({ success: false, error: (err as Error).message }); }
});

router.get('/evaluations/:vapiCallId', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM practice_evaluations WHERE vapi_call_id=$1 AND user_id=$2`, [req.params.vapiCallId, req.userId!]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Değerlendirme bulunamadı' });
    const call = await readCall(req.params.vapiCallId);
    return res.json({ success: true, data: { evaluation: rows[0], scenario: publicScenario(getPracticeScenario(rows[0].scenario_id)!), transcript: call?.transcript || [] } });
  } catch (err) { return res.status(500).json({ success: false, error: (err as Error).message }); }
});

router.get('/history', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, vapi_call_id, scenario_id, status, invalid_reason, score, passed, duration_sec, created_at, judge_output->>'summary_tr' AS summary
         FROM practice_evaluations WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, [req.userId!]);
    const stats = await userScenarioStats(req.userId!);
    // En zayıf 3 adım: puanı 0 olan adımların sıklığı
    const { rows: steps } = await pool.query(
      `SELECT scenario_id, k AS step, COUNT(*) FILTER (WHERE (v)::int = 0) AS zeros, COUNT(*) AS n
         FROM practice_evaluations, jsonb_each_text(step_scores) AS e(k, v) WHERE user_id=$1 AND status='scored' GROUP BY 1,2 ORDER BY zeros DESC, n DESC LIMIT 3`, [req.userId!]);
    const weak = steps.filter(s => Number(s.zeros) > 0).map(s => { const sc = getPracticeScenario(s.scenario_id); const st = sc?.rubric.steps.find(x => x.key === s.step); return { scenario: sc ? `${sc.book_ref} ${sc.title}` : s.scenario_id, step: st?.label || s.step, zeros: Number(s.zeros), n: Number(s.n) }; });
    return res.json({ success: true, data: { items: rows.map(r => ({ ...r, scenario: (() => { const s = getPracticeScenario(r.scenario_id); return s ? `${s.book_ref} ${s.title}` : r.scenario_id; })() })), stats, overall: overall(stats), weak } });
  } catch (err) { return res.status(500).json({ success: false, error: (err as Error).message }); }
});

// Kalibrasyon / test: gerçek görüşme olmadan transkripti hakeme ver (kaydetmez). Admin.
router.post('/dry-run', requireAdmin, json, async (req: Request, res: Response) => {
  try {
    const sc = getPracticeScenario(String(req.body?.scenarioId || ''));
    if (!sc) return res.status(404).json({ success: false, error: 'Senaryo bulunamadı' });
    const transcript = Array.isArray(req.body?.transcript) ? req.body.transcript : [];
    if (!transcript.length) return res.status(400).json({ success: false, error: 'transcript boş' });
    const r = await evaluateTranscript(await judgeKeyFor(req.userId!), sc, transcript);
    return res.json({ success: true, data: r });
  } catch (err) { return res.status(500).json({ success: false, error: (err as Error).message }); }
});

// ─── Webhook sonrası değerlendirme ───────────────────────────────────────────
export async function evaluatePracticeCall(vapiCallId: string, attempt = 1): Promise<void> {
  const record = await readCall(vapiCallId);
  if (!record) return;
  const ownerId = await getCallOwnerUserId(vapiCallId); if (!ownerId) return;
  const scenarioId = (record as any).personaId as string | undefined;
  const sc = scenarioId ? getPracticeScenario(scenarioId) : undefined;
  if (!sc) { console.warn(`[Practice] ${vapiCallId} senaryo yok (${scenarioId}) — değerlendirme atlandı`); return; }
  if (!record.transcript.length) {
    if (attempt <= 3) { setTimeout(() => evaluatePracticeCall(vapiCallId, attempt + 1).catch(console.error), attempt * 5000); return; }
    await saveEval(vapiCallId, ownerId, sc, { status: 'invalid', invalid_reason: 'empty_transcript' }, record.duration);
    broadcastFn(ownerId, 'practice-evaluated', { vapiCallId, status: 'invalid', invalid_reason: 'empty_transcript' });
    return;
  }
  broadcastFn(ownerId, 'practice-evaluating', { vapiCallId, scenarioId: sc.id });
  try {
    const key = await judgeKeyFor(ownerId);
    const r = await evaluateTranscript(key, sc, record.transcript.map(t => ({ role: t.role, text: t.text })));
    const saved = await saveEval(vapiCallId, ownerId, sc, r, record.duration);
    broadcastFn(ownerId, 'practice-evaluated', { vapiCallId, status: r.status, invalid_reason: r.invalid_reason, score: saved.score, passed: saved.passed, evaluation: saved, scenario: publicScenario(sc) });
    console.log(`[Practice] ${vapiCallId} ${sc.id} → ${r.status} ${r.score?.score ?? ''} ($${(r.costUsd ?? 0).toFixed(4)})`);
  } catch (err) {
    console.error(`[Practice] değerlendirme hatası (deneme ${attempt}/3):`, err);
    if (attempt < 3) { setTimeout(() => evaluatePracticeCall(vapiCallId, attempt + 1).catch(console.error), attempt * 10_000); return; }
    await saveEval(vapiCallId, ownerId, sc, { status: 'error' }, record.duration).catch(() => {});
    broadcastFn(ownerId, 'practice-evaluated', { vapiCallId, status: 'error', error: (err as Error).message });
  }
}

async function saveEval(vapiCallId: string, userId: string, sc: PracticeScenario, r: any, duration?: number) {
  const id = 'pe_' + crypto.randomBytes(6).toString('hex');
  const { rows } = await pool.query(
    `INSERT INTO practice_evaluations (id, vapi_call_id, user_id, scenario_id, rubric_version, status, invalid_reason, score, passed, step_scores, forbidden_hits, order_violations, deterministic, judge_output, judge_model, judge_cost_usd, duration_sec)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     ON CONFLICT (vapi_call_id) DO UPDATE SET status=EXCLUDED.status, invalid_reason=EXCLUDED.invalid_reason, score=EXCLUDED.score, passed=EXCLUDED.passed, step_scores=EXCLUDED.step_scores,
       forbidden_hits=EXCLUDED.forbidden_hits, order_violations=EXCLUDED.order_violations, deterministic=EXCLUDED.deterministic, judge_output=EXCLUDED.judge_output, judge_model=EXCLUDED.judge_model, judge_cost_usd=EXCLUDED.judge_cost_usd
     RETURNING *`,
    [id, vapiCallId, userId, sc.id, sc.rubric.rubric_version, r.status, r.invalid_reason ?? null, r.score?.score ?? null, r.score?.passed ?? null,
      JSON.stringify(r.score?.step_scores ?? {}), JSON.stringify([...(r.det?.forbidden_hits ?? []), ...(r.judge?.forbidden_hits ?? [])]), JSON.stringify(r.judge?.order_violations ?? []),
      JSON.stringify({ ...(r.det ?? {}), penalties: r.score?.penalties, cap: r.score?.cap, missingRequired: r.score?.missingRequired, verifyNotes: r.verifyNotes }),
      r.judge ? JSON.stringify(r.judge) : null, r.model ?? null, r.costUsd ?? null, duration ?? null]);
  return rows[0];
}

export default router;
