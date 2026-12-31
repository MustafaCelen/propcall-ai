// node --test tests/engine/end-call-phrases.test.js  (önce: tsc)
// Senaryo kaydında açılış/ara replik endCallPhrases koruması (bkz. src/endCallPhrases.ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { findEndCallPhrasesInPrompt, END_CALL_PHRASES } = require('../../dist/endCallPhrases.js');

const BROKEN = `[Identity]
- Müşteriye her zaman "siz" diye hitap et: "Müsait misiniz", "İyi günler". "Müsait misin", "Hoşça kal" gibi senli ifadeler YASAK.

[Task & Goals]

1. AÇILIŞ:
"Merhaba {{customerName}}! İyi günler! Ben Keller Williams Platin Karma'dan Kaan Bey'in asistanıyım! Çok kısa bir sorum var, müsait misiniz?"
<Yanıtı bekle>
- {{customerName}} boşsa "Merhaba! İyi günler! Ben Keller Williams Platin Karma'dan Kaan Bey'in asistanıyım!" de

2. ANA SORU:
"Alsit Villaları reklamımıza başvurmuştunuz! İlginiz devam ediyor mu?"

7. MÜSAİT DEĞİL:
"Anlıyorum, sizi daha uygun bir zamanda arayalım. İyi günler."
<DERHAL kes, başka hiçbir şey söyleme>

[Error Handling]
- Yanlış kişiye ulaşıldıysa: "Özür dilerim, yanlış numara olmuş. İyi günler." <DERHAL kes>
`;

test('bozuk açılış yakalanır, kapanış cümleleri ve YASAK talimatı yakalanmaz', () => {
  const hits = findEndCallPhrasesInPrompt(BROKEN);
  assert.equal(hits.length, 2, JSON.stringify(hits));
  assert.ok(hits.every(h => h.where === 'açılış' && h.phrase === 'iyi günler'));
});

test('düzeltilmiş açılış temiz', () => {
  const fixed = BROKEN
    .replace('"Merhaba {{customerName}}! İyi günler! Ben', '"Merhaba {{customerName}}! Ben')
    .replace('"Merhaba! İyi günler! Ben', '"Merhaba! Ben');
  assert.deepEqual(findEndCallPhrasesInPrompt(fixed), []);
});

test('ara replikte kes gelmeyen kapanış kalıbı yakalanır', () => {
  const p = `[Task & Goals]\n1. AÇILIŞ:\n"Merhaba! Ben asistanım."\n2. SORU:\n"Görüşmek üzere, şimdi sorum şu: ilgileniyor musunuz?"\n<Yanıtı bekle>\n`;
  const hits = findEndCallPhrasesInPrompt(p);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].where, 'ara replik');
  assert.equal(hits[0].phrase, 'görüşmek üzere');
});

test('açılış varyantları da taranır, büyük harf duyarsız', () => {
  const hits = findEndCallPhrasesInPrompt('1. AÇILIŞ:\n"Merhaba."', [{ label: 'B', text: 'MERHABA, İYİ GÜNLER! Ben asistanım.' }]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].where, 'açılış varyantı');
});

test('liste vapi ile aynı kaynaktan geliyor', () => {
  assert.ok(END_CALL_PHRASES.includes('iyi günler'));
  assert.ok(END_CALL_PHRASES.length >= 10);
});
