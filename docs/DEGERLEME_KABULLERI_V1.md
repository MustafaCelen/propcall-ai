# Değerleme kabulleri

**Sürüm 1.0 · 23.12.2026 · Hazırlayan: Andaç Şahinkaya, KW Platin & Karma**

Karşılaştırmalı rayiç bedel (emsal) yöntemiyle satılık ve kiralık değer hesabının kuralları.
Bir yapay zekâ asistanı ya da yazılımcı bu belgeyi yoruma gerek kalmadan uygulayabilsin diye yazıldı.

**Uygulayana:** Kuralları numara sırasıyla uygula. Belgede olmayan kural ekleme, eksik
bilgiyi tahmin etme. 7. bölümdeki kararları danışmana sor. Kurduktan sonra 8. bölümdeki
üç örneği çalıştır; sonuçlar birebir tutmalı.

---

## 1. Girdiler

### Konu mülk

| Alan | Birim / değer | Zorunlu |
|---|---|---|
| `islem` | satılık · kiralık | evet |
| `tip` | konut · ofis/ticari · bina · otel · arsa · tarla | evet |
| `mahalle` | metin | konutta evet |
| `net_m2` | m² (arsa ve tarlada parsel alanı) | evet |
| `brut_m2` | m²; yoksa net × 1,30 | hayır |
| `alanlar` | ad, m², katsayı listesi (kat, balkon, teras…) | hayır |
| `oda` | "3+1" | hayır |
| `kat`, `bina_kat_sayisi` | kat; zemin dahil, bodrum hariç kat sayısı | hayır, önerilir |
| `bina_yasi` | yıl | hayır |
| `yapi_durumu`, `konum`, `site`, `asansor`, `otopark` | metin, enlem/boylam, evet/hayır | hayır |
| `duzeltme` | %, danışman girer | hayır, yoksa 0 |

### Emsal (her ilan)

| Alan | Birim / değer | Zorunlu |
|---|---|---|
| `fiyat` | TL (kiralıkta TL/ay) | evet |
| `m2` | brüt m² | evet |
| `durum` | satılık ilan · kiralık ilan · gerçekleşen satış | evet |
| `tip`, `mahalle`, `oda`, `kat`, `bina_kat_sayisi`, `bina_yasi` | konu mülkle aynı biçim | hayır |
| `kaynak` | ilan sitesi | hayır |
| `tarih`, `devren`, `link` | tarih, evet/hayır, adres | hayır |

Fiyatı ya da m²'si olmayan ilan listeye alınmaz.

**Kat grupları:** bodrum (kot dahil) · zemin · bahçe · yüksek giriş · sayı (1, 2, 3…) · çatı
(dubleks ve teras kat dahil). İlk dördü "zemin seviyesi" sayılır.

---

## 2. Sabitler

### Pazarlık payı (varsayılan; danışman değiştirebilir)

| | Satılık | Kiralık |
|---|---|---|
| Konut, ofis/ticari, bina, otel | %15 | %10 |
| Arsa, tarla | %20 | %10 |

### Alan katsayıları

| Alan | Katsayı |
|---|---|
| Net → brüt | 1,30 |
| Normal kat, zemin, bodrum kat, çatı katı | 1 |
| Balkon | 1 |
| Kış bahçesi | 0,75 |
| Teras, teras/balkon, bodrum dükkan, bahçe altı, çardak, yaz mutfağı, otopark | 0,50 |
| Dek | 0,40 |
| Asma kat | 0,33 |
| Bahçe, depo | 0,30 |
| Havuz, havuz altı, dükkanın bodrum deposu | 0,25 |

### Diğer

| Sabit | Değer |
|---|---|
| m² alt sınırı | konu alanın %50'si (üst sınır yok) |
| Uç fiyat uyarısı | medyanın %60'ının altı, %140'ının üstü |
| Aykırı fiyat | Ç1 − 1,5 × ÇA altı, Ç3 + 1,5 × ÇA üstü (ÇA = Ç3 − Ç1) |
| Değer aralığı | alt sınır, hesaplanan değerin %5 altı |
| En benzer seçimi | en çok 12 emsal, benzerlik en az %40 |
| Eski ilan | 365 günden eski |
| Bina yaşı grupları | 0–5 · 6–10 · 11–15 · 16–20 · 21–25 · 26–30 · 30+ |

---

## 3. Emsal eleme

"Ele" = seçimden çıkar, nedenini yaz, listede göster. "Uyar" = seçili kalır, yanına uyarı
yazılır. Danışmanın elle seçtiği ya da çıkardığı emsale hiçbir kural dokunmaz.

1. **Tam kopya:** m², fiyat, kat ve oda aynıysa (ya da link aynıysa) biri kalır. Öncelik:
   sahibinden, sonra Hepsiemlak, sonra diğerleri. Diğerini ele.
2. **İşlem türü:** Satılıkta kiralık ilanları, kiralıkta satılık ilanları ve satışları ele.
3. **Mülk tipi:** Tipi yazmayan emsal kalır.
   - Konu konut → arsa, tarla, ticari, dükkan, ofis, komple bina, depo, otel ele.
   - Konu daire → villa, müstakil, köşk, konak, yalı, çiftlik evi ele. Koşul: konu
     mülkün katı biliniyor ya da listede bu tiplerin dışında en az 3 emsal var.
   - Konu arsa/tarla → arsa, tarla ya da imarlı olmayanı ele.
   - Ofis/ticari, bina, otel → otomatik tip elemesi yok.
4. **Zemin seviyesi:** Konu mülkün katı biliniyor ve zemin seviyesinde değilse, zemin
   seviyesindeki emsalleri ele.
5. **Oda:** Konu ±1 oda dışındaysa uyar.
6. **Mahalle:** Konu mülkün mahallesinden emsal varsa, diğer mahalleler için uyar.
7. **Bina yaşı:** Konu mülkün yaş grubu ±1 grup dışındaysa uyar.
8. **Kat bandı:** Emsalin katı banttaysa kalır, değilse ele. Katı bilinmeyen emsal kalır.
   Konu mülkün katı bilinmiyorsa bu kural uygulanmaz.

   | Konu mülkün katı | Bant |
   |---|---|
   | Bodrum | bodrum, zemin |
   | Zemin, bahçe, yüksek giriş | zemin, bahçe, yüksek giriş, 1 |
   | 1 | zemin, bahçe, yüksek giriş, 1, 2 (4. kural zemin seviyesini zaten eler) |
   | Ara kat | kat ±2 (1'in altına, en üst katın üstüne çıkmaz) |
   | En üst kat | en üst kat, 2 altına kadar, artı çatı |
   | Çatı | çatı, en üst kat |

   En üst kat = bina kat sayısı − 1. Konu kat bundan büyük yazılmışsa konu kat en üst sayılır.
9. **Yüksek bina:** Emsalin binası konu binadan 3 ya da daha fazla kat yüksekse uyar.
10. **m²:** Konu alanın %50'sinin altındaysa ele. Konu alan = brüt; yoksa net × 1,30; arsa
    ve tarlada parsel.
11. **Devren** işaretli emsali ele.
12. **Mükerrer:** Kalanlarda m² ve fiyat aynıysa biri kalır (öncelik 1. kuraldaki gibi),
    diğerini ele.
13. **Uç fiyat:** En az 5 emsal kaldıysa, m² fiyatı medyanın %60–140'ı dışında olan için uyar.
14. **Aykırı fiyat:** Sınırları **ham listenin tamamından** hesapla (elenenler dahil, en az 5
    ilan). Dışındakini ele. Çeyreklikler doğrusal ara değerle: sıra = (n − 1) × 0,25 ve
    (n − 1) × 0,75.
15. **Bant ayarı:** Konu mülkün katı biliniyorsa sonuca bak.
    - 8'den az emsal kaldıysa kat bandını genişlet (±3; en üst katta 3 altına kadar; 1.
      katta 3 eklenir) ve 2–14'ü yeniden uygula.
    - 20'den fazla kaldıysa ve konu ara kattaysa (2 ve üstü, en üst değil) bandı ±1'e
      daralt ve 2–14'ü yeniden uygula.

Sonuç = **kural seçimi**.

---

## 4. "En benzer 12" (isteğe bağlı ikinci seçim)

Danışman isterse kural seçiminin yerine geçer.

1. Adaylar: kural seçimi + yalnız **kat bandı** ya da **m²** yüzünden elenenler.
2. Çıkar: aykırı fiyat, 365 günden eski, başka mahalle (mahallesi boş olan kalır), devren.
3. Benzerliği hesapla. İki tarafta da bilgisi olan kalemleri al:

   Benzerlik = 100 × toplam(ağırlık × puan) / toplam(ağırlık), tam sayıya yuvarla.
   Puan 0–1 arasında sınırlanır.

   | Kalem | Ağırlık | Puan |
   |---|---|---|
   | Brüt m² | 20 | 1 − (m² farkı / konu m²) / 0,30 |
   | Bina yaşı | 25 | 1 − yaş farkı / 20 |
   | Oda | 15 | aynı 1 · bir fark 0,4 · fazlası 0 |
   | Uzaklık | 15 | 1 − metre / 2000 |
   | Yapı durumu | 10 | 1 − derece farkı / 3 |
   | Kat türü | 10 | aynı 1 · farklı 0,3 |
   | Site, asansör, otopark | 5 | tutan / karşılaştırılan |

   Yapı derecesi: yapım aşamasında 0 · yeni 0,5 · mükemmel ya da yeni yenilenmiş 1,5 ·
   iyi 2,5 · yenileme gerekiyor 4. Kat türü: bodrum · zemin seviyesi · ara · üst (en üst
   kat ve çatı).
4. İkiden az kalem karşılaştırılabiliyorsa ya da sonuç %40'ın altındaysa çıkar.
5. Benzerliğe göre sırala, m² ve fiyatı aynı olanı bir kez al, ilk 12'yi seç.

---

## 5. Hesap

1. **Emsal m² fiyatı** = fiyat / m². Emsal gerçekleşen satışsa: (fiyat / m²) / (1 − pazarlık).
   Böylece ilan fiyatı düzeyine gelir ve pazarlık iki kez düşülmez.
2. **Ortalama** = seçili emsallerin m² fiyatlarının düz ortalaması. (Danışman isterse medyan.)
3. **Birim** = ortalama × (1 − pazarlık) × (1 + düzeltme).
4. **Hesap alanı:**
   - Alan listesi varsa: (balkon ve teras dışındakilerin m² × katsayı toplamı) × 1,30
     + balkon ve terasların m² × katsayı toplamı. Balkon ve teras 1,30 ile çarpılmaz.
   - Alan listesi yoksa ve net ölçüldüyse: net × 1,30, tam sayıya yuvarlanır.
   - Brütü danışman elle verdiyse o kullanılır; alan listesi de varsa: brüt × (katsayılı
     toplam / katsayısız toplam).
   - Arsa ve tarlada: parsel alanı.
5. **Değer** = birim × hesap alanı.

---

## 6. Yuvarlama ve aralık

| | Tutar | Adım |
|---|---|---|
| Satılık | 5.000.000 TL ve üstü | 500.000 |
| | 1.000.000 – 5.000.000 TL | 100.000 |
| | 1.000.000 TL altı | 10.000 |
| Kiralık | 50.000 TL ve üstü | 5.000 |
| | 50.000 TL altı | 1.000 |

- **Üst** = değer, adımına göre **yukarı** yuvarlanır.
- **Alt** = değer × 0,95, kendi adımına göre **en yakına** yuvarlanır.
- Alt, üste eşit ya da büyük çıkarsa: alt = üst − bir adım.
- Tek rakam istenirse: değer en yakın adıma yuvarlanır.
- Ara adımlarda yuvarlama yapılmaz.

### Bilgi eksikse

| Eksik | Ne yapılır |
|---|---|
| Konu alan | Değer hesaplanmaz, alan istenir |
| Konu kat | 4., 8. ve 15. kurallar atlanır |
| Konu oda, mahalle ya da yaş | İlgili uyarı verilmez |
| Emsalin katı ya da yaşı | Emsal kalır, "bilinmiyor" yazılır |
| 5'ten az ilan | Aykırı ve uç fiyat kuralı çalışmaz; "emsal az, elle kontrol" uyarısı verilir |
| Hiç emsal kalmadı | Değer yazılmaz |

---

## 7. Danışmanın kararı (otomatik yapılmaz)

- **Düzeltme yüzdesi.** Sık kullanılanlar: bodrum/giriş kat −%10 · asansörsüz üst kat
  −%10 · tadilat gerekli −%15 · yeni/bakımlı +%10 · manzara +%10. Sistem önerebilir,
  danışman onaylamadan hesaba girmez.
- **Pazarlık payını değiştirmek.** Lüks konut, uzun süredir yayında olan ilanlar, büyük
  parsel ya da hisseli tarlada pay artabilir (%20–35).
- **Fotoğraf ve ilan metni kontrolü:** bakım durumu, yanlış m², aynı dairenin farklı
  ofislerdeki ilanı.
- **Konum ve segment:** belirgin zayıf ya da belirgin lüks siteleri çıkarmak.
- **Masraf eşiği:** ciddi masraf isteyen evler için alt birim fiyat.
- **Yüksek bina, uç fiyat, başka mahalle, oda ve yaş uyarılarında** emsali tutmak ya da
  çıkarmak.
- **Aynı sitedeki ilanlar:** ortalamaya katmak ya da ayrı göstermek.
- **İlan fiyatı.** Bu hesap rayiç değeri verir; ilan fiyatını danışman mal sahibiyle belirler.

---

## 8. Deneme örnekleri (uydurma veri)

Beklenen sonuç tutmuyorsa kurulum hatalıdır.

### Örnek 1 · Satılık daire

Konu: Örnek Mah., 3+1, 15 yaş, 6 katlı binanın 3. katı, net 100 m², balkon 8 m², brüt 130 m².
Pazarlık %15, düzeltme −%5.

| # | m² | Fiyat | Kat / bina | Oda | Yaş | Kaynak | Not | Kural sonucu |
|---|---|---|---|---|---|---|---|---|
| 1 | 130 | 19.500.000 | 3/6 | 3+1 | 15 | sahibinden | | seçili |
| 2 | 130 | 19.500.000 | 3/6 | 3+1 | 15 | Hepsiemlak | | kopya |
| 3 | 125 | 18.125.000 | 2/5 | 3+1 | 12 | sahibinden | | seçili |
| 4 | 140 | 21.700.000 | 4/6 | 3+1 | 18 | sahibinden | | seçili |
| 5 | 120 | 16.800.000 | 1/5 | 2+1 | 20 | Hepsiemlak | | seçili |
| 6 | 135 | 20.250.000 | 2/6 | 3+1 | 14 | sahibinden | gerçekleşen satış | seçili |
| 7 | 150 | 24.000.000 | 5/7 | 4+1 | 8 | sahibinden | | seçili |
| 8 | 128 | 16.640.000 | zemin/5 | 3+1 | 16 | sahibinden | | zemin seviyesi |
| 9 | 60 | 10.200.000 | 3/5 | 1+1 | 10 | sahibinden | | m² |
| 10 | 132 | 46.200.000 | 3/6 | 3+1 | 12 | Emlakjet | | aykırı fiyat |
| 11 | 126 | 18.900.000 | 3/9 | 3+1 | 22 | sahibinden | | seçili, uyarı: yaş, yüksek bina |
| 12 | 130 | 17.550.000 | 2/5 | 3+1 | 30 | Hepsiemlak | | seçili, uyarı: yaş |
| 13 | 145 | 21.750.000 | 4/6 | 3+1 | – | sahibinden | Komşu Mah. | seçili, uyarı: mahalle |
| 14 | 130 | 65.000 | 3/6 | 3+1 | 15 | sahibinden | kiralık ilan | işlem türü |
| 15 | 260 | 52.000.000 | –/2 | 5+1 | 10 | sahibinden | villa | mülk tipi |
| 16 | 134 | 20.770.000 | 4/6 | 3+1 | 11 | sahibinden | 400 günlük | seçili |

- Hesap alanı: 100 × 1,30 + 8 = **138 m²**. 6 numaranın m² fiyatı: 150.000 / 0,85 = 176.471.
- **Kural seçimi:** 10 emsal (1, 3, 4, 5, 6, 7, 11, 12, 13, 16) · ortalama 151.647 · birim
  122.455 · değer 16.898.790 · **aralık 16.000.000 – 17.000.000 TL**
- **En benzer 12:** 9 emsal (1, 3, 4, 5, 6, 7, 9, 11, 12) · ortalama 153.497 · birim 123.949 ·
  değer 17.104.908 · **aralık 16.000.000 – 17.500.000 TL**. 13 mahalle, 16 tarih nedeniyle
  çıkar; 9 %41 benzerlikle girer.

### Örnek 2 · Kiralık daire

Konu: Örnek Mah., 2+1, 8 yaş, 5 katlı binanın zemin katı, net 80 m², teras 10 m², brüt 104 m².
Pazarlık %10, düzeltme 0. Bütün emsaller Örnek Mah.'dedir.

| # | m² | Kira (TL/ay) | Kat / bina | Oda | Yaş | Kaynak | Kural sonucu |
|---|---|---|---|---|---|---|---|
| 1 | 100 | 55.000 | zemin/5 | 2+1 | 8 | sahibinden | seçili |
| 2 | 105 | 58.800 | bahçe/5 | 2+1 | 10 | sahibinden | seçili |
| 3 | 98 | 56.000 | 1/4 | 2+1 | 5 | Hepsiemlak | seçili |
| 4 | 110 | 63.000 | 1/5 | 3+1 | 12 | sahibinden | seçili |
| 5 | 102 | 60.000 | 2/5 | 2+1 | 7 | sahibinden | kat bandı |
| 6 | 95 | 50.000 | yüksek giriş/6 | 2+1 | 9 | Emlakjet | seçili |
| 7 | 108 | 64.800 | 4/5 | 2+1 | 6 | sahibinden | kat bandı |
| 8 | 48 | 36.000 | 1/5 | 1+1 | 4 | sahibinden | m² |
| 9 | 104 | 20.000.000 | 1/5 | 2+1 | 8 | sahibinden | işlem türü (satılık ilan) |

- Hesap alanı: 80 × 1,30 + 10 × 0,50 = **109 m²**
- **Kural seçimi:** 5 emsal (1, 2, 3, 4, 6) · ortalama 556,09 · birim 500,48 · değer 54.553 ·
  **aralık 50.000 – 55.000 TL/ay**
- **En benzer 12:** 7 emsal (1–7) · ortalama 566,96 · birim 510,26 · değer 55.619 ·
  **aralık 55.000 – 60.000 TL/ay**

### Örnek 3 · Az emsal

Konu: satılık, Örnek Mah., 2+1, yaşı bilinmiyor, 4 katlı binanın 2. katı, net 75 m², brüt 98 m².
Pazarlık %15, düzeltme 0. Bütün emsaller Örnek Mah.'dedir. Alan listesinde tek satır var:
normal kat, 75 m².

| # | m² | Fiyat | Kat / bina | Oda | Yaş | Kaynak | Kural sonucu |
|---|---|---|---|---|---|---|---|
| 1 | 95 | 11.400.000 | 1/4 | 2+1 | – | sahibinden | seçili, yaş bilinmiyor |
| 2 | 105 | 13.650.000 | –/4 | 3+1 | 25 | Hepsiemlak | seçili, kat bilinmiyor |
| 3 | 90 | 11.700.000 | 3/4 | 2+1 | 20 | sahibinden | seçili |
| 4 | 40 | 6.400.000 | 2/4 | 1+0 | – | sahibinden | m² |

- Hesap alanı: 75 × 1,30 = **97,5 m²**
- İki seçim de aynı: 3 emsal (1, 2, 3) · ortalama 126.667 · birim 107.667 · değer 10.497.500 ·
  **aralık 10.000.000 – 10.500.000 TL**
- Çıktıda "emsal az, elle kontrol" uyarısı olmalı.
