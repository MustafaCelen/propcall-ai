// "Değerleme kabulleri v1.0" motoru testleri — `npx tsc && node tests/krb/kabuller.test.js`
// docs/DEGERLEME_KABULLERI_V1.md 8. bölümdeki üç deneme örneği birebir kodlanmıştır;
// beklenen sonuç tutmuyorsa kurulum hatalıdır (belgenin kendi ifadesi).
const assert = require('assert');
const K = require('../../dist/krb/kabuller.js');

const SIMDI = new Date('2026-12-23T00:00:00Z');
const gunOnce = (n) => new Date(SIMDI.getTime() - n * 86400000);

let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('✓', name); } catch (e) { console.error('✗', name, '\n  ', e.message); process.exitCode = 1; } }

const harita = (r) => new Map(r.emsaller.map((e) => [e.id, e]));
const secililer = (r) => r.emsaller.filter((e) => e.sonuc === 'secili').map((e) => Number(e.id)).sort((a, b) => a - b);
const yuvarla2 = (x) => Math.round(x * 100) / 100;

// ─── Örnek 1 · Satılık daire ─────────────────────────────────────────────────
// Konu: Örnek Mah., 3+1, 15 yaş, 6 katlı binanın 3. katı, net 100 m², balkon 8 m², brüt 130 m².
const KONU1 = {
  islem: 'satilik', tip: 'konut', mahalle: 'Örnek Mah.',
  net_m2: 100, brut_m2: 130, alanlar: [{ ad: 'normal kat', m2: 100 }, { ad: 'balkon', m2: 8 }],
  oda: '3+1', kat: 3, bina_kat_sayisi: 6, bina_yasi: 15,
  pazarlik: 0.15, duzeltme: -0.05,
};
const e1 = (id, m2, fiyat, kat, bina, oda, yas, kaynak, ek = {}) => ({
  id, m2, fiyat, kat, bina_kat_sayisi: bina, oda, bina_yasi: yas, kaynak,
  durum: 'satilik_ilan', mahalle: 'Örnek Mah.', tarih: gunOnce(30), ...ek,
});
const EMSAL1 = [
  e1('1', 130, 19_500_000, 3, 6, '3+1', 15, 'sahibinden'),
  e1('2', 130, 19_500_000, 3, 6, '3+1', 15, 'Hepsiemlak'),
  e1('3', 125, 18_125_000, 2, 5, '3+1', 12, 'sahibinden'),
  e1('4', 140, 21_700_000, 4, 6, '3+1', 18, 'sahibinden'),
  e1('5', 120, 16_800_000, 1, 5, '2+1', 20, 'Hepsiemlak'),
  e1('6', 135, 20_250_000, 2, 6, '3+1', 14, 'sahibinden', { durum: 'gerceklesen_satis' }),
  e1('7', 150, 24_000_000, 5, 7, '4+1', 8, 'sahibinden'),
  e1('8', 128, 16_640_000, 'zemin', 5, '3+1', 16, 'sahibinden'),
  e1('9', 60, 10_200_000, 3, 5, '1+1', 10, 'sahibinden'),
  e1('10', 132, 46_200_000, 3, 6, '3+1', 12, 'Emlakjet'),
  e1('11', 126, 18_900_000, 3, 9, '3+1', 22, 'sahibinden'),
  e1('12', 130, 17_550_000, 2, 5, '3+1', 30, 'Hepsiemlak'),
  e1('13', 145, 21_750_000, 4, 6, '3+1', null, 'sahibinden', { mahalle: 'Komşu Mah.' }),
  e1('14', 130, 65_000, 3, 6, '3+1', 15, 'sahibinden', { durum: 'kiralik_ilan' }),
  e1('15', 260, 52_000_000, null, 2, '5+1', 10, 'sahibinden', { tip: 'villa' }),
  e1('16', 134, 20_770_000, 4, 6, '3+1', 11, 'sahibinden', { tarih: gunOnce(400) }),  // 400 günlük ilan
];

test('Örnek 1 — kural seçimi: emsal sonuçları birebir', () => {
  const r = K.degerle(KONU1, EMSAL1, { simdi: SIMDI, secim: 'kural' });
  assert.deepStrictEqual(secililer(r), [1, 3, 4, 5, 6, 7, 11, 12, 13, 16]);
  const m = harita(r);
  assert.strictEqual(m.get('2').neden, 'kopya');
  assert.strictEqual(m.get('8').neden, 'zemin seviyesi');
  assert.strictEqual(m.get('9').neden, 'm²');
  assert.strictEqual(m.get('10').neden, 'aykırı fiyat');
  assert.strictEqual(m.get('14').neden, 'işlem türü');
  assert.strictEqual(m.get('15').neden, 'mülk tipi');
  assert.deepStrictEqual(m.get('11').uyarilar, ['yaş', 'yüksek bina']);
  assert.deepStrictEqual(m.get('12').uyarilar, ['yaş']);
  assert.deepStrictEqual(m.get('13').uyarilar, ['mahalle']);
  assert.deepStrictEqual(m.get('13').bilinmeyen, ['yaş bilinmiyor']);
  for (const id of ['1', '3', '4', '5', '6', '7', '16'])
    assert.deepStrictEqual(m.get(id).uyarilar, [], `emsal ${id} uyarısız olmalı`);
});

test('Örnek 1 — kural seçimi: hesap ve aralık birebir', () => {
  const r = K.degerle(KONU1, EMSAL1, { simdi: SIMDI, secim: 'kural' });
  assert.strictEqual(r.hesapAlani, 138);                                   // 100 × 1,30 + 8
  assert.strictEqual(Math.round(harita(r).get('6').m2Fiyati), 176471);     // 150.000 / 0,85
  assert.strictEqual(Math.round(r.ortalama), 151647);
  assert.strictEqual(Math.round(r.birim), 122455);
  assert.strictEqual(r.deger, 16_898_790);
  assert.deepStrictEqual(r.aralik, { alt: 16_000_000, ust: 17_000_000 });
  assert.strictEqual(r.tekRakam, 17_000_000);
  assert.ok(!r.uyarilar.includes('emsal az, elle kontrol'), '16 ilan var, emsal az uyarısı olmamalı');
});

test('Örnek 1 — en benzer 12: 9 emsal, 9 numara %41 benzerlikle girer', () => {
  const r = K.degerle(KONU1, EMSAL1, { simdi: SIMDI, secim: 'benzer12' });
  assert.deepStrictEqual(secililer(r), [1, 3, 4, 5, 6, 7, 9, 11, 12]);
  const m = harita(r);
  assert.strictEqual(m.get('9').benzerlik, 41);
  assert.strictEqual(m.get('13').neden, 'mahalle');         // 13 mahalle nedeniyle çıkar
  assert.strictEqual(m.get('16').neden, 'eski ilan');       // 16 tarih nedeniyle çıkar
  assert.strictEqual(m.get('8').neden, 'zemin seviyesi');   // 4. kuraldan elenen aday olmaz
  assert.strictEqual(Math.round(r.ortalama), 153497);
  assert.strictEqual(Math.round(r.birim), 123949);
  assert.strictEqual(r.deger, 17_104_908);
  assert.deepStrictEqual(r.aralik, { alt: 16_000_000, ust: 17_500_000 });
});

// ─── Örnek 2 · Kiralık daire ─────────────────────────────────────────────────
// Konu: Örnek Mah., 2+1, 8 yaş, 5 katlı binanın zemin katı, net 80 m², teras 10 m², brüt 104 m².
const KONU2 = {
  islem: 'kiralik', tip: 'konut', mahalle: 'Örnek Mah.',
  net_m2: 80, brut_m2: 104, alanlar: [{ ad: 'normal kat', m2: 80 }, { ad: 'teras', m2: 10 }],
  oda: '2+1', kat: 'zemin', bina_kat_sayisi: 5, bina_yasi: 8,
  pazarlik: 0.10, duzeltme: 0,
};
const e2 = (id, m2, fiyat, kat, bina, oda, yas, kaynak, ek = {}) => ({
  id, m2, fiyat, kat, bina_kat_sayisi: bina, oda, bina_yasi: yas, kaynak,
  durum: 'kiralik_ilan', mahalle: 'Örnek Mah.', tarih: gunOnce(20), ...ek,
});
const EMSAL2 = [
  e2('1', 100, 55_000, 'zemin', 5, '2+1', 8, 'sahibinden'),
  e2('2', 105, 58_800, 'bahçe', 5, '2+1', 10, 'sahibinden'),
  e2('3', 98, 56_000, 1, 4, '2+1', 5, 'Hepsiemlak'),
  e2('4', 110, 63_000, 1, 5, '3+1', 12, 'sahibinden'),
  e2('5', 102, 60_000, 2, 5, '2+1', 7, 'sahibinden'),
  e2('6', 95, 50_000, 'yüksek giriş', 6, '2+1', 9, 'Emlakjet'),
  e2('7', 108, 64_800, 4, 5, '2+1', 6, 'sahibinden'),
  e2('8', 48, 36_000, 1, 5, '1+1', 4, 'sahibinden'),
  e2('9', 104, 20_000_000, 1, 5, '2+1', 8, 'sahibinden', { durum: 'satilik_ilan' }),
];

test('Örnek 2 — kural seçimi: 5 emsal, kuruşlu ortalama/birim birebir', () => {
  const r = K.degerle(KONU2, EMSAL2, { simdi: SIMDI, secim: 'kural' });
  assert.deepStrictEqual(secililer(r), [1, 2, 3, 4, 6]);
  const m = harita(r);
  assert.strictEqual(m.get('5').neden, 'kat bandı');
  assert.strictEqual(m.get('7').neden, 'kat bandı');
  assert.strictEqual(m.get('8').neden, 'm²');
  assert.strictEqual(m.get('9').neden, 'işlem türü');       // satılık ilan, konu kiralık
  assert.strictEqual(r.hesapAlani, 109);                    // 80 × 1,30 + 10 × 0,50
  assert.strictEqual(yuvarla2(r.ortalama), 556.09);
  assert.strictEqual(yuvarla2(r.birim), 500.48);
  assert.strictEqual(r.deger, 54_553);
  assert.deepStrictEqual(r.aralik, { alt: 50_000, ust: 55_000 });
  assert.strictEqual(r.tekRakam, 55_000);
});

test('Örnek 2 — en benzer 12: 7 emsal (1–7), 8 aykırı fiyattan çıkar', () => {
  const r = K.degerle(KONU2, EMSAL2, { simdi: SIMDI, secim: 'benzer12' });
  assert.deepStrictEqual(secililer(r), [1, 2, 3, 4, 5, 6, 7]);
  const m = harita(r);
  assert.strictEqual(m.get('8').neden, 'aykırı fiyat');
  assert.strictEqual(m.get('9').neden, 'işlem türü');       // aday bile olmaz
  assert.strictEqual(yuvarla2(r.ortalama), 566.96);
  assert.strictEqual(yuvarla2(r.birim), 510.26);
  assert.strictEqual(r.deger, 55_619);
  assert.deepStrictEqual(r.aralik, { alt: 55_000, ust: 60_000 });
});

// ─── Örnek 3 · Az emsal ──────────────────────────────────────────────────────
// Konu: satılık, Örnek Mah., 2+1, yaşı bilinmiyor, 4 katlı binanın 2. katı, net 75 m², brüt 98 m².
// Alan listesinde tek satır: normal kat, 75 m².
const KONU3 = {
  islem: 'satilik', tip: 'konut', mahalle: 'Örnek Mah.',
  net_m2: 75, brut_m2: 98, alanlar: [{ ad: 'normal kat', m2: 75 }],
  oda: '2+1', kat: 2, bina_kat_sayisi: 4, bina_yasi: null,
  pazarlik: 0.15, duzeltme: 0,
};
const e3 = (id, m2, fiyat, kat, oda, yas, kaynak) => ({
  id, m2, fiyat, kat, bina_kat_sayisi: 4, oda, bina_yasi: yas, kaynak,
  durum: 'satilik_ilan', mahalle: 'Örnek Mah.', tarih: gunOnce(15),
});
const EMSAL3 = [
  e3('1', 95, 11_400_000, 1, '2+1', null, 'sahibinden'),
  e3('2', 105, 13_650_000, null, '3+1', 25, 'Hepsiemlak'),
  e3('3', 90, 11_700_000, 3, '2+1', 20, 'sahibinden'),
  e3('4', 40, 6_400_000, 2, '1+0', null, 'sahibinden'),
];

test('Örnek 3 — kural seçimi: az emsal, bilinmeyenler ve hesap birebir', () => {
  const r = K.degerle(KONU3, EMSAL3, { simdi: SIMDI, secim: 'kural' });
  assert.deepStrictEqual(secililer(r), [1, 2, 3]);
  const m = harita(r);
  assert.strictEqual(m.get('4').neden, 'm²');
  assert.deepStrictEqual(m.get('1').bilinmeyen, ['yaş bilinmiyor']);
  assert.deepStrictEqual(m.get('2').bilinmeyen, ['kat bilinmiyor']);
  assert.deepStrictEqual(m.get('2').uyarilar, [], 'konu yaşı bilinmiyor → yaş uyarısı verilmez');
  assert.deepStrictEqual(m.get('3').uyarilar, []);
  assert.strictEqual(r.hesapAlani, 97.5);                   // 75 × 1,30 — alan listesi varken yuvarlanmaz
  assert.strictEqual(Math.round(r.ortalama), 126667);
  assert.strictEqual(Math.round(r.birim), 107667);
  assert.strictEqual(r.deger, 10_497_500);
  assert.deepStrictEqual(r.aralik, { alt: 10_000_000, ust: 10_500_000 });
  assert.strictEqual(r.tekRakam, 10_500_000);
  assert.ok(r.uyarilar.includes('emsal az, elle kontrol'), 'çıktıda "emsal az, elle kontrol" olmalı');
});

test('Örnek 3 — en benzer 12 de aynı: 3 emsal, 4 benzerlikten çıkar, uyarı kalır', () => {
  const r = K.degerle(KONU3, EMSAL3, { simdi: SIMDI, secim: 'benzer12' });
  assert.deepStrictEqual(secililer(r), [1, 2, 3]);
  assert.strictEqual(harita(r).get('4').neden, 'benzerlik');  // %40'ın altında kalır
  assert.strictEqual(r.deger, 10_497_500);
  assert.deepStrictEqual(r.aralik, { alt: 10_000_000, ust: 10_500_000 });
  assert.ok(r.uyarilar.includes('emsal az, elle kontrol'));
});

// ─── Danışman kararları ve seçenekler ────────────────────────────────────────
test('elle çıkarılan her zaman dışarıda, elle seçilene hiçbir kural dokunmaz', () => {
  const r = K.degerle(KONU1, EMSAL1, { simdi: SIMDI, secim: 'kural', elleCikarilan: ['1'], elleSecilen: ['8'] });
  const m = harita(r);
  assert.strictEqual(m.get('1').sonuc, 'elendi');
  assert.strictEqual(m.get('1').neden, 'danışman çıkardı');
  assert.strictEqual(m.get('8').sonuc, 'secili', 'zemin seviyesi kuralı elle seçilene dokunamaz');
  // 1 çıkınca 2 artık kopya değildir ("biri kalır"): seçime girer.
  assert.deepStrictEqual(secililer(r), [2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 16]);
});

test('ortalama yöntemi medyan seçilebilir', () => {
  const r = K.degerle(KONU3, EMSAL3, { simdi: SIMDI, secim: 'kural', ortalamaYontemi: 'medyan' });
  assert.strictEqual(Math.round(r.ortalama), 130000);       // medyan(120.000, 130.000, 130.000)
  assert.strictEqual(r.deger, Math.round(130000 * 0.85 * 97.5));
});

test('varsayılan pazarlık tablosu ve sınır durumları', () => {
  assert.strictEqual(K.varsayilanPazarlik('satilik', 'konut'), 0.15);
  assert.strictEqual(K.varsayilanPazarlik('satilik', 'arsa'), 0.20);
  assert.strictEqual(K.varsayilanPazarlik('kiralik', 'tarla'), 0.10);
  // Hiç emsal kalmazsa değer yazılmaz
  const r = K.degerle(KONU1, [e1('14', 130, 65_000, 3, 6, '3+1', 15, 'sahibinden', { durum: 'kiralik_ilan' })], { simdi: SIMDI });
  assert.strictEqual(r.deger, null);
  assert.strictEqual(r.aralik, null);
  assert.ok(r.uyarilar.some((u) => /hiç emsal kalmadı/.test(u)));
});

test('kat çözümleyici serbest metni tanır', () => {
  const g = (k) => { const kb = K.katCozumle(k); return kb ? (kb.grup === 'sayi' ? kb.sayi : kb.grup) : null; };
  assert.strictEqual(g('zemin'), 'zemin');
  assert.strictEqual(g('Bahçe Katı'), 'bahce');
  assert.strictEqual(g('Yüksek Giriş'), 'yuksek_giris');
  assert.strictEqual(g('bodrum'), 'bodrum');
  assert.strictEqual(g('kot 1'), 'bodrum');
  assert.strictEqual(g('3'), 3);
  assert.strictEqual(g('3. kat'), 3);
  assert.strictEqual(g('çatı'), 'cati');
  assert.strictEqual(g('dubleks'), 'cati');
  assert.strictEqual(g('Teras Kat'), 'cati');
  assert.strictEqual(g('giriş katı'), 'zemin');
  assert.strictEqual(g(null), null);
  assert.strictEqual(g(''), null);
});

// ─── Denetim bulgusu regresyonları: kural 8 / kural 15 kat bandı sınırları ──
test('kural 8 — konu en üst kattayken yüksek binanın ara katı banda girmez', () => {
  // Konu 6 katlı binanın 5. katında (en üst). Bant: en üst, 2 altına kadar (3..5), artı çatı;
  // emsal kendi binasının en üst katındaysa da kabul. 9/15 gibi ara katlar elenmeli (denetim bulgusu).
  const konu = { islem: 'satilik', tip: 'konut', mahalle: 'Örnek Mah.', net_m2: 100, oda: '3+1', kat: 5, bina_kat_sayisi: 6, bina_yasi: 15, pazarlik: 0.15, duzeltme: 0 };
  const e = (id, m2, kat, bina) => ({ id, m2, fiyat: 150_000 * m2, kat, bina_kat_sayisi: bina, oda: '3+1', bina_yasi: 15, kaynak: 'sahibinden', durum: 'satilik_ilan', mahalle: 'Örnek Mah.', tarih: gunOnce(30) });
  const r = K.degerle(konu, [
    e('1', 120, 5, 6), e('2', 122, 4, 6), e('3', 124, 3, 6), e('4', 126, 'çatı', 6),
    e('5', 128, 10, 10),            // kendi binasının en üst katı → bantta
    e('6', 130, 9, 15),             // 15 katlı binanın ara katı → kat bandı (bulgu: önceden seçili kalıyordu)
    e('7', 132, 2, 6),              // en üstün 3 altı → kat bandı
    e('8', 134, 5, 6), e('9', 136, 4, 6), e('10', 138, 3, 6), e('11', 140, 5, 6),
  ], { simdi: SIMDI, secim: 'kural' });
  const m = harita(r);
  assert.deepStrictEqual(secililer(r), [1, 2, 3, 4, 5, 8, 9, 10, 11]);   // 9 emsal → bant ayarı tetiklenmez
  assert.strictEqual(m.get('6').neden, 'kat bandı');
  assert.strictEqual(m.get('7').neden, 'kat bandı');
  assert.ok(m.get('5').uyarilar.includes('yüksek bina'));                // 10 katlı bina ≥ konu+3 → yalnız uyarı
});

test('kural 15 — 1. katta genişletme banda yalnız 3. katı ekler, 4 girmez', () => {
  // Konu 1. katta; normal geçişte 8'den az emsal kalır → bant genişler: "1. katta 3 eklenir".
  const konu = { islem: 'satilik', tip: 'konut', mahalle: 'Örnek Mah.', net_m2: 100, oda: '3+1', kat: 1, bina_kat_sayisi: 6, bina_yasi: 15, pazarlik: 0.15, duzeltme: 0 };
  const e = (id, m2, kat) => ({ id, m2, fiyat: 150_000 * m2, kat, bina_kat_sayisi: 6, oda: '3+1', bina_yasi: 15, kaynak: 'sahibinden', durum: 'satilik_ilan', mahalle: 'Örnek Mah.', tarih: gunOnce(30) });
  const r = K.degerle(konu, [
    e('1', 120, 1), e('2', 122, 1), e('3', 124, 1), e('4', 126, 2), e('5', 128, 2),
    e('6', 130, 3),                 // normal bant dışı; genişletmede girer
    e('7', 132, 4),                 // bulgu: önceden genişletmede 4. kat da giriyordu — girmemeli
  ], { simdi: SIMDI, secim: 'kural' });
  const m = harita(r);
  assert.deepStrictEqual(secililer(r), [1, 2, 3, 4, 5, 6]);
  assert.strictEqual(m.get('7').neden, 'kat bandı');
});

console.log(`\n${passed} test geçti${process.exitCode ? ', HATA var' : ''}`);
