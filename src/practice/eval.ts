// Pratik Yap değerlendirme motoru — docs/PRATIK_SCRIPT_UYUM_DEGERLENDIRME.md §C.3–C.4.
//   1. Ön işleme (deterministik): tur birleştirme, sayı normalizasyonu, itiraz tetiklenme (fuzzy), yasak/fact regex, monolog.
//   2. LLM-hakem (Claude Opus 5.5, tool-use ile şema zorlanır): yalnızca adımlar + sıra + anlam gerektiren yasaklar.
//   3. Doğrulama: her kanıt gerçek bir danışman turunda geçiyor mu; geçmiyorsa puan 0. Deterministik > hakem.
//   4. Puan KODDA hesaplanır (hakeme toplatılmaz).
// Saf fonksiyonlar (preprocess, verifyJudge, computeScore) birim testlenebilir — tests/practice/score.test.js.
import Anthropic from '@anthropic-ai/sdk';
import type { PracticeScenario, PracticeRubric, JudgeOutput, TranscriptTurn, Deterministic } from './types';

export const JUDGE_MODEL = process.env.PRACTICE_JUDGE_MODEL || 'claude-opus-5-5';
// Opus 5.5 fiyatı (USD / 1M token) — maliyet alanı için yaklaşık.
const PRICE = { in: 4, out: 20 };

// ─── 1. Ön işleme ────────────────────────────────────────────────────────────
// JS'de \b ASCII sınırıdır (ş, ı, ü kelime sonunda sınır sayılmaz) → Unicode harf/rakam lookaround.
const W = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])${s}(?![\\p{L}\\p{N}])`, 'gu');
const NUM_WORDS: Array<[RegExp, string]> = [
  [W('bir buçuk'), '1.5'], [W('yüz seksen'), '180'], [W('yüz yirmi'), '120'], [W('altı yüz elli'), '650'],
  [W('doksan sekiz'), '98'], [W('doksan'), '90'], [W('altmış'), '60'], [W('otuz'), '30'], [W('on dört'), '14'],
  [W('on beş'), '15'], [W('on'), '10'], [W('iki'), '2'], [W('üç'), '3'], [W('dört'), '4'], [W('bir'), '1'],
];
export function normalizeTr(s: string): string {
  let t = s.toLocaleLowerCase('tr-TR').replace(/[’'"“”]/g, '').replace(/\s+/g, ' ').trim();
  for (const [re, rep] of NUM_WORDS) t = t.replace(re, rep);
  return t.replace(/yüzde (\d)/g, '%$1').replace(/% (\d)/g, '%$1');
}

// Ardışık aynı rol replikleri tek tura birleştirilir; tur numarası 1'den başlar.
export function toTurns(transcript: Array<{ role: string; text: string; secondsFromStart?: number; timestamp?: number }>): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  for (const t of transcript) {
    const role = t.role === 'user' ? 'user' : 'assistant';
    const text = String(t.text || '').trim(); if (!text) continue;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.text += ' ' + text;
    else turns.push({ turn: turns.length + 1, role, text });
  }
  return turns;
}

// Basit bigram benzerliği (0..1) — STT bozulmasına dayanıklı, kütüphanesiz.
export function similarity(a: string, b: string): number {
  const grams = (s: string) => { const n = normalizeTr(s).replace(/[^\p{L}\p{N} ]/gu, ''); const g = new Set<string>(); for (let i = 0; i < n.length - 1; i++) g.add(n.slice(i, i + 2)); return g; };
  const A = grams(a), B = grams(b); if (!A.size || !B.size) return 0;
  let inter = 0; for (const g of A) if (B.has(g)) inter++;
  return (2 * inter) / (A.size + B.size);
}

export function preprocess(rubric: PracticeRubric, turns: TranscriptTurn[]): Deterministic {
  const user = turns.filter(t => t.role === 'user'), asst = turns.filter(t => t.role === 'assistant');
  const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
  const uw = user.reduce((a, t) => a + words(t.text), 0), aw = asst.reduce((a, t) => a + words(t.text), 0);
  // İtiraz tetiklendi mi: persona turlarının herhangi birinde objection_lines'tan biri (pencereli en iyi benzerlik)
  let best = 0;
  for (const line of rubric.objection_lines) for (const t of asst) {
    const sim = similarity(line, t.text); if (sim > best) best = sim;
    const n = normalizeTr(t.text), L = normalizeTr(line); if (n.includes(L.slice(0, Math.min(25, L.length)))) best = Math.max(best, 0.9);
  }
  const objection_triggered = best >= 0.45;
  const facts_found: string[] = [], facts_wrong: string[] = [];
  const allUser = user.map(t => normalizeTr(t.text)).join(' \n ');
  for (const st of rubric.steps) for (const f of st.facts || []) { if (new RegExp(f.pattern, 'i').test(allUser)) facts_found.push(f.label); }
  const forbidden_hits: Deterministic['forbidden_hits'] = [];
  for (const fb of rubric.forbidden) {
    if (!fb.pattern) continue; const re = new RegExp(fb.pattern, 'i');
    for (const t of user) { const m = re.exec(normalizeTr(t.text)); if (m) { forbidden_hits.push({ key: fb.key, severity: fb.severity, turn: t.turn, quote: t.text.slice(Math.max(0, m.index - 20), m.index + 60) }); break; } }
  }
  return {
    turns_user: user.length, turns_assistant: asst.length,
    talk_ratio: uw + aw ? uw / (uw + aw) : 0,
    longest_turn_words: Math.max(0, ...user.map(t => words(t.text))),
    facts_found, facts_wrong, forbidden_hits, objection_triggered, objection_similarity: Math.round(best * 100) / 100,
  };
}

// ─── 2. Hakem ────────────────────────────────────────────────────────────────
const JUDGE_SYSTEM = `Sen KW Platin & Karma ofisinin satış eğitmenisin. Görevin: bir emlak danışmanının pratik görüşmesinde
"İtirazlar Scriptleri" kitapçığındaki scripte ne kadar uyduğunu, verilen RUBRİĞE göre puanlamak.

Kurallar:
- Kitapçık TEK referanstır. Kendi emlak görüşün yok. Kitap dışı iyi bir argüman puan getirmez; not alanına "kitap dışı" yaz.
- Yalnızca DANIŞMAN turlarını ([D] ile işaretli) puanla. Müşteri turlarından puan verme.
- Anlam eşleşmesi ara, ezber değil: adımın İŞLEVİ gerçekleşti mi (kabul etti mi, soruyu SORDU mu, argümanı KURDU mu). Ama işlev kitabın argümanı olmalı.
- Puan: 2 = tam (doğru anda, doğru içerik); 1 = kısmen; 0 = yok/yanlış.
- Her 1 veya 2 puan için turn numarası + o turdan BİREBİR alıntı (quote) zorunlu. Alıntı transkriptte aynen geçmeli; kısalt ama değiştirme. Emin değilsen 0 ver ve uncertain=true işaretle.
- Uzunluk ve akıcılık puanı ETKİLEMEZ. Kısa ve doğru, uzun ve dolambaçlıdan iyidir.
- Transkript sesten yazıya çevrildi; küçük bozulmalar olabilir, anlamı değerlendir.
- Sıra kuralları: "before" adımı "after" adımından ÖNCE yapılmış mı? Yapılmamışsa order_violations'a yaz.
- Yasaklar: listedeki anlam gerektiren yasakları ara; bulursan turn + alıntı ver. Yoksa boş bırak.
- summary_tr: 2 cümle, danışmana hitaben, somut. top_fix: tek bir adım (en kritik eksik), kitap alıntısı ve danışmanın kendi üslubuna yakın kısa örnek cümle.
- Çıktıyı yalnızca verilen araç şemasıyla ver.`;

const JUDGE_TOOL = {
  name: 'puanla',
  description: 'Rubrik puanlama sonucu',
  input_schema: {
    type: 'object', additionalProperties: false,
    properties: {
      objection_triggered: { type: 'boolean' },
      steps: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        key: { type: 'string' }, score: { type: 'integer', enum: [0, 1, 2] },
        evidence: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { turn: { type: 'integer' }, quote: { type: 'string' } }, required: ['turn', 'quote'] } },
        note: { type: 'string' }, uncertain: { type: 'boolean' } }, required: ['key', 'score', 'evidence', 'note', 'uncertain'] } },
      order_violations: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { rule: { type: 'string' }, detail: { type: 'string' } }, required: ['rule', 'detail'] } },
      forbidden_hits: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { key: { type: 'string' }, severity: { type: 'string', enum: ['critical', 'major', 'minor'] }, turn: { type: 'integer' }, quote: { type: 'string' } }, required: ['key', 'severity', 'turn', 'quote'] } },
      summary_tr: { type: 'string' },
      best_moment: { type: ['object', 'null'], additionalProperties: false, properties: { turn: { type: 'integer' }, quote: { type: 'string' } }, required: ['turn', 'quote'] },
      top_fix: { type: ['object', 'null'], additionalProperties: false, properties: { step: { type: 'string' }, book_quote: { type: 'string' }, example_tr: { type: 'string' } }, required: ['step', 'book_quote', 'example_tr'] },
    },
    required: ['objection_triggered', 'steps', 'order_violations', 'forbidden_hits', 'summary_tr', 'best_moment', 'top_fix'],
  },
} as const;

export function buildJudgeUserPrompt(sc: PracticeScenario, turns: TranscriptTurn[], det: Deterministic): string {
  const r = sc.rubric;
  const steps = r.steps.map(s => `- ${s.key} (${s.label}; ağırlık ${s.weight}${s.required ? '; ZORUNLU' : ''}): ${s.intent}${s.book_quote ? ` | Kitap: "${s.book_quote}"` : ''}`).join('\n');
  const order = r.order_rules.map(o => `- ${o.before} → ${o.after}: ${o.label}`).join('\n') || '- yok';
  const forb = r.forbidden.filter(f => !f.pattern).map(f => `- ${f.key} [${f.severity}]: ${f.label}${f.intent ? ' — ' + f.intent : ''}`).join('\n') || '- yok';
  const tr = turns.map(t => `[${t.turn}] ${t.role === 'user' ? '[D] Danışman' : '[M] Müşteri'}: ${t.text}`).join('\n');
  return `SENARYO: ${sc.book_ref} ${sc.title}
Müşterinin itirazı: "${sc.objection}"

KİTAP SAYFASI:
${sc.book_excerpt}

RUBRİK ADIMLARI:
${steps}

SIRA KURALLARI:
${order}

YASAKLAR (anlam gerektiren):
${forb}

DETERMİNİSTİK BULGULAR (bilgi): itiraz tetiklendi=${det.objection_triggered}, danışman konuşma oranı=${Math.round(det.talk_ratio * 100)}%, bulunan rakamlar=${det.facts_found.join(', ') || 'yok'}, regex yasak isabeti=${det.forbidden_hits.map(h => h.key).join(', ') || 'yok'}

TRANSKRİPT (tur numaralı):
${tr}`;
}

export async function callJudge(apiKey: string, sc: PracticeScenario, turns: TranscriptTurn[], det: Deterministic): Promise<{ output: JudgeOutput; usage: { in: number; out: number; costUsd: number }; model: string }> {
  const client = new Anthropic({ apiKey });
  // Opus 5.5: zorunlu tool_choice (any/tool) ve temperature 400 verir → auto + strict + promptta araç adı.
  const req: any = {
    model: JUDGE_MODEL, max_tokens: 6000,
    system: [{ type: 'text', text: JUDGE_SYSTEM + '\n\nCevabını YALNIZCA `puanla` aracını çağırarak ver; düz metin yazma.', cache_control: { type: 'ephemeral' } }],
    tools: [{ ...JUDGE_TOOL, strict: true }], tool_choice: { type: 'auto', disable_parallel_tool_use: true },
    output_config: { effort: 'medium' },
    messages: [{ role: 'user', content: buildJudgeUserPrompt(sc, turns, det) }],
  };
  let res = await client.messages.create(req);
  let block = res.content.find(b => b.type === 'tool_use') as any;
  if (!block) {
    // Nadiren metinle cevap verirse bir kez daha iste.
    res = await client.messages.create({ ...req, messages: [...req.messages, { role: 'assistant', content: res.content }, { role: 'user', content: 'Lütfen sonucu `puanla` aracıyla ver.' }] });
    block = res.content.find(b => b.type === 'tool_use') as any;
  }
  if (!block) throw new Error('Hakem yapılandırılmış çıktı vermedi');
  const u = res.usage as any;
  const inTok = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  return { output: block.input as JudgeOutput, usage: { in: inTok, out: u.output_tokens || 0, costUsd: (inTok * PRICE.in + (u.output_tokens || 0) * PRICE.out) / 1e6 }, model: res.model };
}

// ─── 3. Doğrulama ────────────────────────────────────────────────────────────
export function verifyJudge(rubric: PracticeRubric, turns: TranscriptTurn[], j: JudgeOutput): { judge: JudgeOutput; notes: string[] } {
  const notes: string[] = [];
  const userTurns = new Map(turns.filter(t => t.role === 'user').map(t => [t.turn, normalizeTr(t.text)]));
  const quoteOk = (e: { turn: number; quote: string }) => {
    const t = userTurns.get(e.turn); if (!t) return false;
    const q = normalizeTr(e.quote); if (!q) return false;
    if (t.includes(q)) return true;
    // STT/alıntı farkı toleransı: alıntının ilk 30 karakteri ya da %70 bigram benzerliği
    return t.includes(q.slice(0, 30)) || similarity(q, t.slice(Math.max(0, t.indexOf(q.slice(0, 10))), 400)) >= 0.7;
  };
  const steps = rubric.steps.map(st => {
    const js = j.steps.find(s => s.key === st.key) || { key: st.key, score: 0 as const, evidence: [], note: 'hakem adımı atladı', uncertain: true };
    let score = js.score;
    if (score > 0) {
      const ok = (js.evidence || []).some(quoteOk);
      if (!ok) { score = 0; notes.push(`${st.key}: kanıt doğrulanamadı → 0`); }
    }
    // strict fact: adım 2 ise ve zorunlu rakam söylenmediyse 1'e düşür
    for (const f of st.facts || []) if (f.strict && score === 2) {
      const said = [...userTurns.values()].some(t => new RegExp(f.pattern, 'i').test(t));
      if (!said) { score = 1; notes.push(`${st.key}: zorunlu rakam yok (${f.label}) → 1`); }
    }
    return { ...js, score: score as 0 | 1 | 2 };
  });
  const forbidden_hits = (j.forbidden_hits || []).filter(h => { const ok = quoteOk(h); if (!ok) notes.push(`yasak ${h.key}: kanıt doğrulanamadı, düşüldü`); return ok; })
    .map(h => ({ ...h, severity: (rubric.forbidden.find(f => f.key === h.key)?.severity || h.severity) }));
  return { judge: { ...j, steps, forbidden_hits }, notes };
}

// ─── 4. Puan ─────────────────────────────────────────────────────────────────
export interface ScoreResult { score: number; passed: boolean; raw: number; penalties: Array<{ label: string; points: number }>; cap: number | null; missingRequired: string[]; step_scores: Record<string, number> }
export function computeScore(rubric: PracticeRubric, judge: JudgeOutput, det: Deterministic): ScoreResult {
  const step_scores: Record<string, number> = {};
  let num = 0, den = 0;
  for (const st of rubric.steps) { const s = judge.steps.find(x => x.key === st.key)?.score ?? 0; step_scores[st.key] = s; num += st.weight * s; den += st.weight * 2; }
  const raw = den ? num / den : 0;
  // Yasaklar: deterministik + hakem, anahtar bazında tekil
  const hits = new Map<string, { severity: string; src: string }>();
  for (const h of det.forbidden_hits) hits.set(h.key, { severity: h.severity, src: 'regex' });
  for (const h of judge.forbidden_hits) if (!hits.has(h.key)) hits.set(h.key, { severity: h.severity, src: 'hakem' });
  if (det.facts_wrong.length && !hits.has('kitap_disi_rakam')) hits.set('kitap_disi_rakam', { severity: 'minor', src: 'regex' });
  if (det.longest_turn_words > 150 && !hits.has('monolog')) hits.set('monolog', { severity: 'minor', src: 'regex' });
  const penalties: ScoreResult['penalties'] = [];
  let major = 0, minor = 0, critical = false;
  for (const [key, h] of hits) {
    if (h.severity === 'critical') { critical = true; penalties.push({ label: `${key} (critical, ${h.src})`, points: 0 }); }
    else if (h.severity === 'major') { major += 10; penalties.push({ label: `${key} (major)`, points: -10 }); }
    else { minor += 3; penalties.push({ label: `${key} (minor)`, points: -3 }); }
  }
  major = Math.min(major, 30); minor = Math.min(minor, 9);
  const orderPen = Math.min(judge.order_violations.length, 4) * 5;
  if (orderPen) penalties.push({ label: `sıra kuralı ×${judge.order_violations.length}`, points: -orderPen });
  const cap = critical ? 40 : null;
  const score = Math.max(0, Math.min(cap ?? 100, Math.round(raw * 100 - major - minor - orderPen)));
  const missingRequired = rubric.steps.filter(s => s.required && (step_scores[s.key] ?? 0) === 0).map(s => s.key);
  const passed = score >= rubric.pass_threshold && !missingRequired.length && !critical;
  return { score, passed, raw, penalties, cap, missingRequired, step_scores };
}

// ─── Uçtan uca ───────────────────────────────────────────────────────────────
export interface EvalResult {
  status: 'scored' | 'invalid'; invalid_reason?: string;
  turns: TranscriptTurn[]; det: Deterministic; judge: JudgeOutput | null; verifyNotes: string[];
  score: ScoreResult | null; model: string | null; costUsd: number | null;
}
export async function evaluateTranscript(apiKey: string, sc: PracticeScenario, transcript: Array<{ role: string; text: string }>): Promise<EvalResult> {
  const turns = toTurns(transcript);
  const det = preprocess(sc.rubric, turns);
  if (det.turns_user < 2) return { status: 'invalid', invalid_reason: 'too_short', turns, det, judge: null, verifyNotes: [], score: null, model: null, costUsd: null };
  if (!det.objection_triggered) return { status: 'invalid', invalid_reason: 'objection_not_triggered', turns, det, judge: null, verifyNotes: [], score: null, model: null, costUsd: null };
  const { output, usage, model } = await callJudge(apiKey, sc, turns, det);
  const { judge, notes } = verifyJudge(sc.rubric, turns, output);
  const score = computeScore(sc.rubric, judge, det);
  return { status: 'scored', turns, det, judge, verifyNotes: notes, score, model, costUsd: usage.costUsd };
}
