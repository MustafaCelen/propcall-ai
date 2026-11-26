# KRB Faz 0 — İlk doğruluk ölçümü (2026-11-25)

Amaç: motorun "olası değer"i gerçekleşen satışa ne kadar yakın? Yöntem: Databank'tan 2026 Temmuz–Ekim
arası 20 gerçek daire satışı (Beşiktaş, Sarıyer, Şişli, Kadıköy; villa/çatı dubleksi/uç ₺/m² hariç) →
adres Nominatim ile koordinata (17 sokak düzeyi, 3 mahalle merkezi) → konu mülk → Fizbot'tan bugünkü
emsaller (danışman hesabı, günlük kota 20 → 17 vaka tamamlandı, 3'ü ertesi güne kaldı) → motor →
satış fiyatı TCMB İstanbul KFE ile Kasım 2026'ya taşınıp karşılaştırıldı (Haz 216,6 → Eki 233,1).

## Sonuç (17 vaka, kalibre edilmiş varsayılanlarla)

| Ölçüt | Değer | Hedef (plan §7) |
|---|---|---|
| Ortalama mutlak sapma (MAPE) | **%26,5** | ≤ %8 |
| Medyan mutlak sapma | %21,1 | — |
| Yanlılık (işaretli ortalama) | +%6,3 (motor hafif yüksek) | ~0 |
| Satışın aralığa düşmesi | 6/17 | ≥ %75 |
| İki uç vaka hariç (c10, c16) MAPE | %18,7 | — |

Vaka bazında sapma: c01 −30 · c02 +6 ✓ · c03 +14 · c04 +21 ✓ · c05 −20 · c06 −23 · c07 +28 · c08 −26 ·
c09 +1 ✓ · c10 +78 · c11 +9 ✓ · c12 −18 · c13 +5 ✓ · c14 −35 · c15 −21 ✓ · c16 +94 · c17 +23.

## Kalibrasyon (havuz sabit, parametre varyantları yerelde)

İlk 10 vakada: mahalle kriteri (15 puan) + pasif ilanda tam pazarlık payı (%8) + aralık 20/80 ve en az
±%8 → MAPE %26,0 → %22,8, yanlılık +%13 → +%6,6, aralık isabeti 2/10 → 5/10. Bu üçü varsayılan yapıldı.
17 vakada ek varyantlar (mesafe ağırlığı, 10 emsal, yaş ağırlığı 0) anlamlı fark vermedi (±1 puan).

## Neden %8 değil %26 — gözlemler

1. **Konum belirsizliği en büyük hata kaynağı.** Faz 0'da adres otomatik geokodlandı (sokak merkezi,
   3 vakada mahalle merkezi). c16 (Geylani Sitesi, Akatlar) Etiler'in lüks cebine düştü → +%94; c03'te
   600 m daire Fulya/Esentepe'ye taştı → +%14…28. Gerçek kullanımda danışman pini binaya koyup alanı
   çizer; bu hata sınıfı büyük ölçüde kaybolur. **Ölçüm, ürünün gerçek kullanımından kötümser.**
2. **Konu mülkün eksik nitelikleri.** Databank'ta kat %15, yaş %15 dolu. c07'de yaş girilmemişti →
   motor sıfır yaş yeni proje emsallerini seçti (+%28). c10 52 yaşındaki bina 148 bin ₺/m²'ye satılmış
   (muhtemelen kentsel dönüşüm/durum etkisi) → +%78. Danışman girişinde bu alanlar dolu olur.
3. **İlan ≠ satış.** Motor ilan verisine dayanıyor (pasif ilanlar dahil); kapanışlar ilan fiyatlarının
   altında. Pasif pazarlık payını %4'ten %8'e çıkarmak yanlılığı yarıya indirdi, hâlâ +%6. Ofis
   kapanışlarında ilan fiyatı olmadığı için gerçek pazarlık payı ölçülemiyor (plan: yeni kapanış
   girişinde ilan fiyatı zorunlu). Geçici öneri: pazarlık payı %10.
4. **Fizbot yaş alanı Sahibinden kovası** ("31 ve üzeri" → 31). 31 ile 52 yaş aynı banda düşüyor;
   eski bina indirimi yetersiz. Yaş bandı >30 için ek düzeltme düşünülebilir, veri yok.
5. **Aralık** 25/75 çok dardı (1/8); 20/80 + min ±%8 ile 6/17. Gerçek belirsizlik için ±%12–15 gerekiyor
   gibi; güven derecesi "A" fazla cömert — A için yayılım şartı sıkılaştırılmalı.
6. Çapraz kontrol olarak **ofis kapanış medyanı (ilçe, son 6 ay)** bazı vakalarda motordan iyi (c07:
   183 bin vs gerçek 171 bin; motor 236 bin). Motor sonucu ile ofis medyanı arasında %20+ fark varsa
   raporda uyarı veriliyor; ağırlıklı birleşim (örn. %70 motor + %30 ofis medyanı) denenebilir.

## Formül araması (2026-11-25 öğleden sonra, 17 vaka, havuz sabit)

Soru: hangi emsaller hesaba girsin, ağırlıkları ne olsun ki satışların çoğu ±%8'e düşsün? Yöntem:
(1) emsal düzeyinde "oracle" analizi — her emsalin tarih düzeltmeli ₺/m²'si gerçek satışa ne kadar yakın,
hangi özellik iyi emsali ayırıyor; (2) ~4000 rastgele formül (filtre × ağırlık × merkez × seçim), ilan→satış
kesintisi leave-one-out ile diğer vakalardan öğrenilerek; (3) işaret edilen değişiklikler gerçek motora
parametre olarak eklenip SABİT kesintiyle doğrulandı. Araçlar: `scratchpad/krb_formula_search.js`
(oracle | variants | search), `krb_engine_ab.js` (motor A/B).

**Bulgular**

1. **Hiçbir emsal özelliği tek başına "iyi emsal"i ayırmıyor.** Tür, DOM, mesafe, mahalle, m² farkı,
   Fizbot fiyat konumu: her kovada emsalin kendisi ±%8 içinde kalma oranı %14–22. Hata emsal ağırlığında
   değil, havuzun konumunda/konu mülkün niteliğinde.
2. **İki vaka çifti aynı havuzu paylaşıyor** (c01/c13 Akatlar: satışlar %55 farklı; c02/c06 Nispetiye:
   %24 farklı). Hiçbir havuz formülü ikisini birden tutamaz → bu veriyle tavan 15/17, gerçekçi tavan
   ~8–9/17. Aynı 6 vaka her formülde uzak (c06, c07, c08, c10, c14, c16): yaş/kat/konum girdisi eksik
   ya da hatalı.
3. **İlan → satış boşluğu %8 değil ~%14.** Havuz medyanına göre gerçek satış medyanı −%15; öğrenilen
   kesinti formüller arasında %12–15'te kararlı. Aktif/pasif ayrımı anlamlı fark vermedi.
4. **Az ve en benzer emsal, kare ağırlık.** En iyi 50 formülde m² çekirdeği %88 (tüm uzayda %61),
   benzerlik puanına göre ilk-K seçimi %64 (%21), sinyal^2 %84 (%61); ortalama/geometrik/budanmış
   ortalama hiç yok → ağırlıklı medyan kalıyor. Mesafe çekirdeği 100/400 m (eski 300/1000).
5. Yalnız-pasif, yalnız-aktif, en-yakın-K, mahalle zorunlu, Fizbot cezası, yorgun ilan atma: tek
   başına ±1 vaka, tutarlı kazanç yok.

**Yeni varsayılanlar (motor A/B, sabit kesinti, LOO yok):**

| Adım | ±8 | ±12 | MAPE | medyan | yanlılık | c10/c16 hariç MAPE |
|---|---|---|---|---|---|---|
| Eski varsayılan | 1/17 | 3 | %26,6 | %21,1 | +8,6 | %18,7 |
| + pazarlık %14 | 4/17 | 5 | %23,9 | %19,6 | +1,5 | %17,2 |
| + mesafe 100/400 | 4/17 | 5 | %22,4 | %18,3 | +2,7 | %15,9 |
| + ağırlık² | 5/17 | 6 | %22,0 | %18,8 | +2,1 | %15,6 |
| + seçim puana göre | 6/17 | 7 | %20,6 | %14,6 | +4,2 | %14,0 |
| **+ m² ağırlığı 30 (yeni)** | **6/17** | **7** | **%19,7** | **%14,9** | **+4,4** | **%13,2** (medyan %12,1) |

Vaka bazında (yeni): c01 −17 · c02 −1 ✓ · c03 +3 ✓ · c04 +2 ✓ · c05 −6 ✓ · c06 −23 · c07 +25 · c08 −24 ·
c09 +7 ✓ · c10 +46 · c11 +2 ✓ · c12 −12 · c13 +15 · c14 −37 · c15 −10 · c16 +91 · c17 +15.
Rastgele aramanın LOO en iyisi 7–8/17 idi; parametreler aynı 17 vakadan türediği için bir miktar iyimser.
Gerçek test: danışman girişli (pin binada, yaş/kat dolu) yeni kapanışlar.

Yan etkiler: pazarlık payı liste fiyatı önerisini de besliyor → hızlı +%7, piyasa +%14, iddialı +%24,5
(eskiden +4/+8/+14). Güven derecesi hâlâ cömert: c07/c10/c14 "A" aldı; A için yayılım şartı sıkılaştırılmalı.

## Faz 0b — "danışman girişi" simülasyonu (2026-11-26, 20 vaka)

Soru: pin binada, alan çizili, yaş/kat/asansör/otopark/site dolu olsa hata nereye iner? Yapılan: Databank
açıklamalarından apartman/site adları çıkarıldı (Önal Apt, Petek Sitesi, Arya Sitesi, Akyap Sitesi, Geylani
Sitesi, Tunçman Apt…); 6 vaka site/bina düzeyinde (OSM Overpass, Photon, Fizbot ilan koordinatı), kalanı doğru
sokak merkezi; 250 m yarıçaplı çokgen; tüm nitelikler girildi; Fizbot'tan taze havuz (20 vaka, kota tam);
motor koşuldu. Araçlar: `scratchpad/faz0b_geocode.js`, `faz0b_run.js`, `faz0b_pool.json`.

**Sonuç: hipotez çürüdü.** 17 ortak vakada MAPE %19,7 → %39,8 (yeni formül), eski formülle %26,6 → %37,2.
20 vakada ±8 isabet 3/20, yanlılık +%12. Pinler çoğunlukla <150 m oynadı; fark pinde değil. Dar alan
(250 m) havuzu küçültüp daha pahalı ürün sınıfına kaydırdı (c05, c09, c13, c17). 600 m kalmalı.

**Formül yeni havuzda hiç fark yaratmıyor:** 8 varyant (eski formül → pazarlık %14 → mesafe → ağırlık² →
seçim → m² 30 → pazarlık %20 → 12 emsal) MAPE %33–36 bandında. Dünkü kalibrasyon eski havuza özgüydü;
yeni varsayılanlar GEÇİCİ sayılmalı, bir daha ince ayar yapılmamalı.

**Asıl bulgu — yer gerçeği (Databank) ile ilan havuzu uyuşmuyor.** Eski ve yeni havuz medyanı gerçek
satışın %30–160 üstünde: c03 +65, c07 +33, c10 +161, c13 +61, c16 +105, c17 +94. Aynı dairenin ilanı bulunan
üç vakada ilan→satış: c16 Geylani 20,3 M → 19,5 M (−%4, 30 günde kalkmış; Databank net 90 m², ilan 100 m²),
c14 Arya 34 M → 24,5 M (−%28), c15 Akyap 21,5 M → 20 M (−%7). Geylani Sitesi 203 k/m² iken 250 m çevresi
465 k/m² (Etiler yeni projeler): aynı mahallede ürün sınıfı 2× fark. "Komşu ilan" yanıltıcı, "aynı site/bina
ilanı" en güçlü emsal.

**Çıkarımlar**
1. Önce yer gerçeğini doğrula: c03, c07, c10, c13, c16, c17 satış fiyatları tam bedel mi, m² hangi ölçü?
   Kapanışı yapan danışmanla teyit edilmeden bu vakalar kalibrasyonda kullanılmamalı.
2. Motor: konu mülke "site/bina adı" alanı; ilan başlığı eşleşen emsale baskın ağırlık; kısa sürede kalkan
   pasif aynı-site ilanında pazarlık payı %14 değil ~%4.
3. Kapanış girişinde ilan fiyatı + ilan linki zorunlu: pazarlık payı ancak böyle ölçülür (3 örnek: %4–28).
4. Ofis kapanışları doğrudan emsal (500 m, 12 ay, kind: sold) — ilan havuzundan bağımsız ikinci ayak.

**Ek (2026-11-26 öğleden sonra):** Havuzlarda ofisin kendi ilanları bulundu (11 vaka; m²/oda/kat/yaş/kalkış
ayı eşleşmesi, `scratchpad` arama): ilan→satış −2…−12 %, medyan ≈ −5 %. Databank fiyatları doğru; şişkin olan
çevre havuzu. "Hızlı kalkan, medyan altı pasif" filtresi (MAPE 22–26) ve **ofis kapanış medyanı harmanı**
(mahalle, 12 ay, m² ±30, kendisi hariç, `office_blend.js`) de işe yaramadı: ofis medyanı vakaya göre
−50…+136 % sapıyor (Bebek, Şişli Merkez, Etiler'de aynı mahallede 2× ürün sınıfı farkı); ağırlık arttıkça
MAPE kötüleşiyor. Sonuç: eldeki hiçbir kaynak kombinasyonu bu piyasada ±%8'e ulaşmıyor; motor çıktısı
"aralık + kanıt tablosu" olarak konumlanmalı, nokta tahmin olarak değil.

## Sıradaki adımlar

- c18–c20 ertesi gün koşulur (kota). Faz 0'ı danışman eliyle tekrar: aynı 17 mülkte pini binaya koy,
  alanı çiz, yaş/kat gir → MAPE'nin gerçek kullanımda nereye indiğini gösterir (beklenti %12–15).
- Parametre denemeleri (havuz sabit, Fizbot'a gitmeden): pazarlık payı %10; güven A için yayılım ≤%10;
  ofis medyanı ile harmanlama; >30 yaş ek indirim %3–5.
- Kalıcı doğruluk panosu: her rapor saklanıyor; kapanış girilince eşleşme ve sapma otomatik.
- Araç: `scratchpad/faz0.js` (koşu), `faz0_calib.js` (yerel A/B), `faz0_pool.json` (17 havuz önbelleği).
