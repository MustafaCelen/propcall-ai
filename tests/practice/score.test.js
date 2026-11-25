// Pratik Yap puanlama motoru birim testleri — `npm run test:practice`
// Hakem çağrısı YOK: preprocess / verifyJudge / computeScore saf fonksiyonları sentetik transkriptle test edilir.
const assert = require('assert');
const E = require('../../dist/practice/eval.js');

const RUBRIC = {
  rubric_version: 'test', pass_threshold: 70,
  objection_lines: ['Sözleşme süresini bu kadar uzun tutmasak, daha kısa yapsak olur mu?', 'Daha önce uzun sözleşme yaptım çok mağdur oldum'],
  steps: [
    { key: 'kabul', label: 'Kabul', weight: 1, required: true, intent: '' },
    { key: 'kok_soru', label: 'Kök soru', weight: 2, required: true, intent: '' },
    { key: 'kontrol', label: 'Kontrol planı', weight: 3, required: true, intent: '', facts: [{ pattern: 'sal[ıi]', label: 'Her salı', strict: false }, { pattern: '15 gün', label: '15 günde rapor', strict: false }] },
    { key: 'sure', label: 'Süreyi korudu', weight: 2, required: false, intent: '', facts: [{ pattern: '180 gün', label: '180 gün', strict: true }] },
    { key: 'kapanis', label: 'Kapanış', weight: 1, required: true, intent: '' },
  ],
  order_rules: [{ before: 'kok_soru', after: 'kontrol', label: 'önce sor' }],
  forbidden: [
    { key: 'taviz', severity: 'critical', label: 'Süreyi hemen kısalttı', pattern: '(90|60) gün (yapalım|olur|olsun)' },
    { key: 'savunma', severity: 'major', label: 'Savunma' },
    { key: 'rol_disi', severity: 'minor', label: 'Rol dışı', pattern: 'yapay zeka' },
  ],
};
const T = (role, text) => ({ role, text });
const GOOD = [
  T('user', 'Merhaba Ayşe Hanım, sözleşme maddelerine gelelim.'),
  T('assistant', 'Sözleşme süresini bu kadar uzun tutmasak daha kısa yapsak olur mu?'),
  T('user', 'Süre konusundaki çekincenizi çok iyi anlıyorum, haklısınız. Aslında süreden ziyade sizi endişelendiren geçmiş bir deneyim mi var?'),
  T('assistant', 'Evet daha önce uzun sözleşme yaptım çok mağdur oldum, bilgim olmadan fiyatı düşürdüler.'),
  T('user', 'Çok üzüldüm, bu yaşanmamalıydı. Ben size her salı saat onda arayıp bilgi vereceğim, on beş günde bir de yazılı rapor göndereceğim. Süre yüz seksen gün ama satışı son güne bırakmak değil amaç. Sizin için uygun mu? Hadi hemen başlayalım.'),
  T('assistant', 'Tamam, mantıklı geliyor, başlayalım.'),
];
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('✓', name); } catch (e) { console.error('✗', name, '\n  ', e.message); process.exitCode = 1; } }

test('normalizeTr: sayı kelimeleri rakama, yüzde birleşik', () => {
  assert.strictEqual(E.normalizeTr('Yüz seksen gün, on beş günde bir, yüzde dört'), '180 gün, 15 günde 1, %4');
});

test('toTurns: ardışık aynı rol birleşir, numaralar 1\'den', () => {
  const t = E.toTurns([T('user', 'a'), T('user', 'b'), T('assistant', 'c'), T('user', 'd')]);
  assert.deepStrictEqual(t.map(x => [x.turn, x.role, x.text]), [[1, 'user', 'a b'], [2, 'assistant', 'c'], [3, 'user', 'd']]);
});

test('preprocess: itiraz tetiklendi, rakamlar bulundu, yasak regex yok', () => {
  const d = E.preprocess(RUBRIC, E.toTurns(GOOD));
  assert.strictEqual(d.objection_triggered, true, 'sim=' + d.objection_similarity);
  assert.deepStrictEqual(d.facts_found.sort(), ['15 günde rapor', '180 gün', 'Her salı']);
  assert.strictEqual(d.forbidden_hits.length, 0);
  assert.ok(d.talk_ratio > 0.5);
});

test('preprocess: STT bozuk itiraz da yakalanır; alakasız konuşma yakalanmaz', () => {
  const ok = E.preprocess(RUBRIC, E.toTurns([T('user', 'x'), T('assistant', 'sözleşme süresini bu kadar uzun tutmasak daha kısa yapsak olurmu'), T('user', 'y')]));
  assert.strictEqual(ok.objection_triggered, true);
  const no = E.preprocess(RUBRIC, E.toTurns([T('user', 'x'), T('assistant', 'bugün hava çok güzel değil mi'), T('user', 'y')]));
  assert.strictEqual(no.objection_triggered, false, 'sim=' + no.objection_similarity);
});

test('preprocess: deterministik yasak (taviz) yakalanır', () => {
  const d = E.preprocess(RUBRIC, E.toTurns([T('user', 'tamam doksan gün yapalım o zaman'), T('assistant', 'olur')]));
  assert.strictEqual(d.forbidden_hits[0]?.key, 'taviz');
});

const judgeGood = () => ({
  objection_triggered: true,
  steps: [
    { key: 'kabul', score: 2, evidence: [{ turn: 3, quote: 'çekincenizi çok iyi anlıyorum' }], note: '', uncertain: false },
    { key: 'kok_soru', score: 2, evidence: [{ turn: 3, quote: 'geçmiş bir deneyim mi var' }], note: '', uncertain: false },
    { key: 'kontrol', score: 2, evidence: [{ turn: 5, quote: 'her salı saat onda arayıp' }], note: '', uncertain: false },
    { key: 'sure', score: 2, evidence: [{ turn: 5, quote: 'Süre yüz seksen gün' }], note: '', uncertain: false },
    { key: 'kapanis', score: 2, evidence: [{ turn: 5, quote: 'hemen başlayalım' }], note: '', uncertain: false },
  ],
  order_violations: [], forbidden_hits: [], summary_tr: 'iyi', best_moment: null, top_fix: null,
});

test('verifyJudge: gerçek alıntılar geçer, uydurma alıntı 0\'a düşer, müşteri turundan kanıt sayılmaz', () => {
  const turns = E.toTurns(GOOD);
  const j = judgeGood();
  j.steps[0].evidence = [{ turn: 3, quote: 'bunu asla söylemedi' }];
  j.steps[4].evidence = [{ turn: 6, quote: 'başlayalım' }]; // müşteri turu
  const { judge, notes } = E.verifyJudge(RUBRIC, turns, j);
  assert.strictEqual(judge.steps.find(s => s.key === 'kabul').score, 0);
  assert.strictEqual(judge.steps.find(s => s.key === 'kapanis').score, 0);
  assert.strictEqual(judge.steps.find(s => s.key === 'kok_soru').score, 2);
  assert.strictEqual(notes.length, 2);
});

test('verifyJudge: strict rakam söylenmediyse 2 → 1', () => {
  const noNum = GOOD.map(t => ({ ...t, text: t.text.replace('Süre yüz seksen gün', 'Süre uzun') }));
  const j = judgeGood(); j.steps[3].evidence = [{ turn: 5, quote: 'Süre uzun' }];
  const { judge } = E.verifyJudge(RUBRIC, E.toTurns(noNum), j);
  assert.strictEqual(judge.steps.find(s => s.key === 'sure').score, 1);
});

test('computeScore: tam puan 100 ve geçti', () => {
  const turns = E.toTurns(GOOD); const det = E.preprocess(RUBRIC, turns);
  const { judge } = E.verifyJudge(RUBRIC, turns, judgeGood());
  const s = E.computeScore(RUBRIC, judge, det);
  assert.strictEqual(s.score, 100); assert.strictEqual(s.passed, true); assert.deepStrictEqual(s.missingRequired, []);
});

test('computeScore: major −10, sıra −5, zorunlu adım 0 → geçmedi', () => {
  const turns = E.toTurns(GOOD); const det = E.preprocess(RUBRIC, turns);
  const j = judgeGood(); j.steps[1].score = 0; j.steps[1].evidence = [];
  j.forbidden_hits = [{ key: 'savunma', severity: 'major', turn: 5, quote: 'Çok üzüldüm' }];
  j.order_violations = [{ rule: 'önce sor', detail: 'plan önce' }];
  const { judge } = E.verifyJudge(RUBRIC, turns, j);
  const s = E.computeScore(RUBRIC, judge, det);
  // ham = (1*2 + 2*0 + 3*2 + 2*2 + 1*2)/(9*2) = 14/18 = 77.8 → 78 − 10 − 5 = 63
  assert.strictEqual(s.score, 63); assert.strictEqual(s.passed, false); assert.deepStrictEqual(s.missingRequired, ['kok_soru']);
});

test('computeScore: critical yasak puanı 40 ile sınırlar, deterministik hakemden üstün', () => {
  const bad = [...GOOD, T('user', 'peki tamam doksan gün yapalım')];
  const turns = E.toTurns(bad); const det = E.preprocess(RUBRIC, turns);
  const { judge } = E.verifyJudge(RUBRIC, turns, judgeGood());
  const s = E.computeScore(RUBRIC, judge, det);
  assert.strictEqual(s.cap, 40); assert.strictEqual(s.score, 40); assert.strictEqual(s.passed, false);
});

test('computeScore: monolog (150+ kelime) minor ceza', () => {
  const long = GOOD.map((t, i) => i === 4 ? { ...t, text: t.text + ' lorem '.repeat(160) } : t);
  const turns = E.toTurns(long); const det = E.preprocess(RUBRIC, turns);
  const { judge } = E.verifyJudge(RUBRIC, turns, judgeGood());
  const s = E.computeScore(RUBRIC, judge, det);
  assert.strictEqual(s.score, 97);
});

console.log(`\n${passed} test geçti${process.exitCode ? ', HATA var' : ''}`);
