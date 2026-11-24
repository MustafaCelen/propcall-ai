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

## Sıradaki adımlar

- c18–c20 ertesi gün koşulur (kota). Faz 0'ı danışman eliyle tekrar: aynı 17 mülkte pini binaya koy,
  alanı çiz, yaş/kat gir → MAPE'nin gerçek kullanımda nereye indiğini gösterir (beklenti %12–15).
- Parametre denemeleri (havuz sabit, Fizbot'a gitmeden): pazarlık payı %10; güven A için yayılım ≤%10;
  ofis medyanı ile harmanlama; >30 yaş ek indirim %3–5.
- Kalıcı doğruluk panosu: her rapor saklanıyor; kapanış girilince eşleşme ve sapma otomatik.
- Araç: `scratchpad/faz0.js` (koşu), `faz0_calib.js` (yerel A/B), `faz0_pool.json` (17 havuz önbelleği).
