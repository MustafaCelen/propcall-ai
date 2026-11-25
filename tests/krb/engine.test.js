// KRB motoru birim testleri — `npm run build && node tests/krb/engine.test.js`
// Elle hesaplanmış küçük setler: aykırı ayıklama, sinyal sınıfı, tarih düzeltmesi, ağırlıklı medyan, sınır durumları.
const assert = require('assert');
const E = require('../../dist/krb/engine.js');

const NOW = new Date('2026-11-25T00:00:00Z');
const SUB = { lat: 41.0810, lng: 29.0330, net_m2: 110, mahalle: 'Etiler', oda: '3+1', kat: '3', toplam_kat: 6, bina_yasi: 10, asansor: true, otopark: true, site: false };
const comp = (id, over = {}) => ({
  id, kind: 'passive', lat: 41.0812, lng: 29.0335, mahalle: 'Etiler Mahallesi', net_m2: 110, brut_m2: 130, oda: '3+1', kat: '3', toplam_kat: 6, bina_yasi: 10,
  asansor: true, otopark: true, site: false, price: 22_000_000, price_date: '2026-10-15', days_on_market: 30, ...over,
});
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('✓', name); } catch (e) { console.error('✗', name, '\n  ', e.message); process.exitCode = 1; } }

test('medyan ve ağırlıklı yüzdelik', () => {
  assert.strictEqual(E.median([3, 1, 2]), 2);
  assert.strictEqual(E.median([1, 2, 3, 4]), 2.5);
  assert.strictEqual(E.median([]), null);
  const q = E.weightedQuantile([{ v: 100, w: 1 }, { v: 200, w: 1 }, { v: 300, w: 8 }], 0.5);
  assert.ok(q > 250 && q <= 300, 'ağır olan medyanı belirler: ' + q);
  assert.strictEqual(E.weightedQuantile([{ v: 100, w: 1 }, { v: 300, w: 1 }], 0.5), 200, 'iki eşit ağırlık → ortalama');
  assert.strictEqual(E.weightedQuantile([{ v: 100, w: 1 }], 0.25), 100);
});

test('aykırı ayıklama: medyanın %35 altı ve %50 üstü, sağduyu kuralları', () => {
  const comps = [comp('a'), comp('b', { price: 21_000_000 }), comp('c', { price: 23_000_000 }), comp('d', { price: 22_500_000 }),
    comp('low', { price: 9_000_000 }),        // 81.818 ₺/m² < 200.000 × 0.65
    comp('high', { price: 40_000_000 }),      // 363.636 > 200.000 × 1.5
    comp('bad', { price: 300_000 })];         // fiyat < 500.000 → sanity
  const f = E.flagOutliers(comps);
  assert.strictEqual(f.get('a'), null); assert.strictEqual(f.get('low'), 'low'); assert.strictEqual(f.get('high'), 'high'); assert.strictEqual(f.get('bad'), 'sanity');
});

test('aykırı ayıklama: 4\'ten az veride aykırı aranmaz', () => {
  const f = E.flagOutliers([comp('a'), comp('b', { price: 60_000_000 })]);
  assert.strictEqual(f.get('b'), null);
});

test('sinyal sınıfı: hızlı kapanan ucuz pasif = 1.0, yorgun aktif = 0.2, pahalı+uzun → kademe düşer', () => {
  const med = 200_000;
  assert.strictEqual(E.classifySignal(comp('x', { days_on_market: 20, price: 21_000_000 }), med).weight, 1.0);
  assert.strictEqual(E.classifySignal(comp('y', { kind: 'active', days_on_market: 200 }), med).weight, 0.2);
  assert.strictEqual(E.classifySignal(comp('z', { kind: 'passive', days_on_market: 200, price: 26_000_000 }), med).weight, 0.4);
  const fz = E.classifySignal(comp('w', { kind: 'active', days_on_market: 90, price: 22_000_000, fz_pricing_ratio_pct: 0.3 }), med);
  assert.ok(Math.abs(fz.weight - 0.4) < 1e-9, 'aktif 0.6 − Fizbot pahalı 0.2 = 0.4 (' + fz.weight + ')');
  assert.strictEqual(E.classifySignal(comp('s', { kind: 'sold' }), med).weight, 1.0);
});

test('tarih düzeltmesi: endeks oranı birebir uygulanır', () => {
  const index = { '2026-05': 196.7, '2026-10': 215.0 };
  const c = comp('t', { kind: 'sold', price: 10_000_000, price_date: '2026-05-10' });
  const a = E.adjustments(SUB, c, index, new Date('2026-10-20T00:00:00Z'));
  assert.strictEqual(a.adjusted, Math.round(10_000_000 * 215.0 / 196.7));
  assert.strictEqual(a.list.length, 1);
  // Endekste bugünün ayı yoksa en yakın önceki ay kullanılır
  const b = E.adjustments(SUB, c, index, new Date('2026-11-25T00:00:00Z'));
  assert.strictEqual(b.adjusted, Math.round(10_000_000 * 215.0 / 196.7));
});

test('tür ve nitelik düzeltmeleri emsale uygulanır', () => {
  const a = E.adjustments(SUB, comp('a', { kind: 'active', asansor: false }), null, NOW);
  const names = a.list.map(x => x.name);
  assert.ok(names.includes('Pazarlık payı (aktif ilan)'));
  const as = a.list.find(x => x.name === 'Asansör');
  assert.ok(as && as.pct > 0, 'emsalde asansör yok → fiyatı yukarı');
  assert.ok(a.warnings.length === 1, 'endeks yok uyarısı');
});

test('benzerlik: aynı mülk ≈ 95+, uzak/farklı düşer; eksik bilgi nötr', () => {
  assert.ok(E.similarity(SUB, comp('same'), NOW).total >= 95);
  const far = E.similarity(SUB, comp('far', { lat: 41.10, lng: 29.10, net_m2: 80, oda: '2+1', bina_yasi: 40, price_date: '2026-01-01' }), NOW).total;
  assert.ok(far < 40, 'uzak/farklı ' + far);
  const sub2 = { ...SUB, bina_yasi: null, kat: null, oda: null };
  assert.ok(E.similarity(sub2, comp('n'), NOW).total >= 80);
});

test('valuate: otomatik seçim aykırıları dışlar, ağırlıklı medyan × m², güven', () => {
  const comps = [
    comp('p1', { price: 22_000_000, days_on_market: 20 }), comp('p2', { price: 21_500_000, days_on_market: 40 }), comp('p3', { price: 23_000_000, days_on_market: 90 }),
    comp('a1', { kind: 'active', price: 24_000_000, days_on_market: 30 }), comp('a2', { kind: 'active', price: 25_000_000, days_on_market: 200 }),
    comp('out', { price: 50_000_000 }),
  ];
  const v = E.valuate(SUB, comps, { now: NOW, index: null });
  const out = v.comps.find(c => c.id === 'out');
  assert.strictEqual(out.outlier, 'high'); assert.strictEqual(out.selected, false);
  assert.strictEqual(v.selectedCount, 5);
  assert.ok(v.value > 18_000_000 && v.value < 23_000_000, 'değer makul (≈22 M × 0,86 pazarlık payı): ' + v.value);
  assert.ok(v.low <= v.value && v.value <= v.high);
  assert.strictEqual(v.value, Math.round(v.medianTlM2 * 110));
  assert.ok(['A', 'B'].includes(v.confidence), 'güven ' + v.confidence + ' ' + v.confidenceNotes.join(';'));
  assert.ok(v.listPrice.market > v.value);
});

test('valuate: şerefiye ve elle seçim', () => {
  const comps = [comp('p1'), comp('p2', { price: 21_000_000 }), comp('p3', { price: 23_000_000 }), comp('p4', { price: 30_000_000 })];
  const auto = E.valuate(SUB, comps, { now: NOW });
  const manual = E.valuate(SUB, comps, { now: NOW, selectedIds: ['p1', 'p4'], premiumPct: 0.10 });
  assert.strictEqual(manual.selectedCount, 2);
  assert.strictEqual(manual.valueWithPremium, Math.round(manual.value * 1.10));
  assert.ok(manual.warnings.some(w => /En az 3/.test(w)));
  assert.ok(manual.value > auto.value, 'pahalı emsal seçince değer artar');
});

test('valuate: sınır durumları çökmez', () => {
  const v0 = E.valuate(SUB, [], { now: NOW });
  assert.strictEqual(v0.value, null); assert.strictEqual(v0.confidence, 'C');
  const v1 = E.valuate(SUB, [comp('onlyActive', { kind: 'active' })], { now: NOW });
  assert.ok(v1.value > 0); assert.strictEqual(v1.confidence, 'C');
  const v2 = E.valuate(SUB, [comp('nom2', { net_m2: null, brut_m2: null })], { now: NOW });
  assert.strictEqual(v2.value, null);
  const old = E.valuate(SUB, [comp('old', { price_date: '2025-01-01' })], { now: NOW });
  assert.ok(old.warnings.some(w => /aydan eski/.test(w)));
});

console.log(`\n${passed} test geçti${process.exitCode ? ', HATA var' : ''}`);
