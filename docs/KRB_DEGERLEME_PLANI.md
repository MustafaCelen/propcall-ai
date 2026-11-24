# KRB (Karşılaştırmalı Rayiç Bedel) Değerleme Modülü — Plan ve Öneriler

Tarih: 2026-11-24 · Durum: taslak, karar bekliyor · Sahip: Mustafa

## 1. Amaç ve kapsam

Danışmanın bir konut için, emsal ilan ve satış verisine dayanan, tarih düzeltmeli, şerefiye ayarlı
bir **rayiç bedel aralığı** üretmesi ve bunu mülk sahibine sunulabilir bir **KRB raporu** olarak
çıkarması. İlk sürüm yalnızca **konut (daire)**; arsa, villa, ticari sonra.

Bu bir SPK değerleme raporu DEĞİL. Hukuki niteliği "danışman görüşü / pazarlama analizi". Rapor bunu
açıkça yazar (KW'de de CMA böyle konumlanır).

## 2. Piyasa nasıl yapıyor (TR + KW)

| Oyuncu | Veri | Yöntem | Bize dersi |
|---|---|---|---|
| **Endeksa** (Doğuş grubu) | İlan verisi + tapu satış istatistikleri + kendi endeksleri | Emsal karşılaştırma (konutların ~%90'ı) + makine öğrenmesi/sinir ağı modellerinin karması; sonuç "ortalama + aralık" | Nokta değer değil **aralık** ver; ML'yi emsalin yerine değil yanına koy |
| **REIDIN** | 81 il / 258 ilçe ilan verisi, aylık Emlak Endeks | Hedonik endeks, m² fiyat değişimi, kira çarpanı | İlçe bazlı aylık **endeks** tarih düzeltmesinin omurgası |
| **Fizbot** | 10M+ ilan (sahibinden/hepsiemlak/emlakjet…), aktif + pasif (yayından kalkmış) ilanlar, fiyat geçmişi | Emsal karşılaştırma, bölge analizi, Excel çıktısı; herkese açık API yok | **Pasif ilan = en yakın "gerçekleşen" vekili**; kaldırılma tarihi ve son fiyatı kritik |
| **SPK lisanslı değerleme** (UDES) | Emsal + maliyet + gelir yaklaşımı | Emsal başına düzeltme tablosu (konum, kat, cephe, yaş, alan, pazarlama payı); oranlar uzman takdiri, sabit tablo yok | Düzeltmeleri **emsale** uygula (konuya değil), her düzeltmeyi raporda göster |
| **KW CMA** (ABD, Command) | MLS satış verisi | 4–6 emsal, ±%10 m², son 3 ay (üst sınır 6), aktif/bekleyen ilanlar "yön" bilgisi olarak; düzeltme emsale | TR'de MLS yok → satılmış veri yerine **pasif ilan + tapu istatistiği + danışman girişi** |

KW Türkiye'nin yayımlanmış bir KRB standardı bulunamadı (ALC/eğitim materyallerinde "KRB" sunumu var,
teknik şartname yok). Öneri: KW ABD CMA kurallarını TR verisine uyarlayıp **kendi KRB standardımızı**
yazmak ve raporda "Keller Williams Platin Karma KRB Standardı v1" diye adlandırmak.

## 3. Veri kaynakları ve erişim gerçekliği

| Kaynak | Ne verir | Erişim | Faz |
|---|---|---|---|
| **Fizbot** | Aktif/pasif ilan: adres (mahalle), m² (brüt/net), oda, kat/toplam kat, yaş, ısıtma, site, fiyat geçmişi, ilan ve kaldırılma tarihi | Herkese açık API yok; Excel export sayfa sayfa ve kısıtlı (kullanılamaz). Karar 2026-11-24: **talep anında emsal araması adaptörü** — danışman konu mülkü girince modül, **danışmanın KENDİ Fizbot hesabıyla** tek bir emsal araması yapar (mahalle, m² ±%20, aktif+pasif, 12 ay), en fazla 100 ilan, insan hızında; sonuç havuza yazılır. Toplu çekme yok. Kurumsal API görüşmesi paralel açılır; gelirse adaptör değişir, motor değişmez | 1 |
| **Danışmanın kendi kapanışları** | Gerçek satış fiyatı, tarih, mülk özellikleri | Modülde manuel giriş; PropCall CRM'deki kazanılan lead'lerden | 1 |
| **Ofis kapanış havuzu** | Platin Karma'nın tüm danışmanlarının gerçekleşen satışları | Aynı giriş, ofis bazında paylaşımlı (en değerli uzun vadeli varlık) | 2 |
| **TCMB Konut Fiyat Endeksi** | Aylık, TR + bölge (TR10 İstanbul vb.), 2010=100; kaynak banka ekspertizleri | EVDS API, ücretsiz anahtar; seri TP.KFE.TR ve bölgesel seriler | 1 |
| **TÜİK TÜFE** | Aylık enflasyon | EVDS API | 1 |
| **TÜİK konut satış adedi** | İl (aylık), seçilmiş ilçe detayı 2015'ten beri (TAKBİS) | Veri portalı tablo indirme; API yok, aylık toplu içe aktarım | 2 |
| **REIDIN / Endeksa endeksleri** | İlçe/mahalle m² endeksi | Ücretli abonelik; API görüşülmeli | 3 (bütçeye göre) |
| **TKGM** | Gerçek tapu satış bedeli | Kamuya açık değil (beyan edilen bedel ayrıca güvenilmez) | — |

**Türkiye'ye özgü uyarılar**
- İlan fiyatı ≠ satış fiyatı. Pazarlık payı bölge ve dönemle değişir (tipik %5–12). Modül bunu sabit
  almaz; danışman kapanışlarından **ilan→satış oranı** öğrenir, veri yetersizse bölge varsayılanı kullanır.
- Enflasyon + KFE: 12 ay önceki fiyatlar nominal olarak anlamsız. Her emsal **ilan/kaldırılma tarihinden
  bugüne** endeksle güncellenir (bkz. §5.3). 12 aydan eski emsal otomatik seçime girmez.
- Brüt/net m² karmaşası ilanlarda yaygın. Modül **net m²** üzerinden hesaplar; net yoksa brüt×0,85 tahmini,
  raporda işaretli.
- Aynı mülkün birden fazla ofiste/portalda ilanı → tekilleştirme (mahalle + m² ±2 + kat + fiyat ±%3).

## 4. Kullanıcı akışı

1. **Konu mülk girişi:** adres/mahalle (harita pin), net/brüt m², oda, kat/toplam kat, bina yaşı, cephe,
   ısıtma, asansör, otopark, site içi, manzara, durum (sıfır/yenilenmiş/eski). Fizbot/ilan linkinden
   otomatik doldurma (faz 2).
2. **Emsal havuzu:** Fizbot Excel yükle **veya** daha önce yüklenen bölge havuzundan çek **veya** elle
   ekle. Her emsal: aktif / pasif / satıldı (danışman kapanışı) etiketi.
3. **Otomatik emsal seçimi** (§5.1) → danışman ekler/çıkarır, her çıkarma için neden seçer.
4. **Düzeltmeler** (§5.2): otomatik önerilen katsayılar + şerefiye için danışmanın **manuel ±%** girişi.
5. **Sonuç:** ağırlıklı m² fiyatı, değer aralığı (düşük / olası / yüksek), **önerilen liste fiyatı** ve
   **beklenen satış fiyatı** ayrı ayrı.
6. **Rapor** (§6): PDF + paylaşılabilir link; mülk sahibi görünümü ve danışman görünümü.

## 5. Değerleme motoru

### 5.1 Emsal seçimi (otomatik, puanlı)

Aday filtresi (sert): aynı mahalle (yoksa komşu mahalle, raporda işaretli) · konut tipi aynı ·
net m² ±%20 · tarih ≤ 12 ay · fiyat/m² bölge medyanının 0,5–2 katı (aykırı temizliği).

Benzerlik puanı 0–100 (ağırlıklar başlangıç, ofis verisiyle kalibre edilecek):

| Kriter | Ağırlık | Puanlama |
|---|---|---|
| Mesafe | 25 | ≤300 m tam, 1 km'de 0 |
| Net m² farkı | 20 | ±%5 tam, ±%20'de 0 |
| Tarih | 20 | ≤3 ay tam, 12 ayda 0 |
| Bina yaşı | 10 | ±3 yıl tam, ±15'te 0 |
| Kat konumu | 10 | aynı sınıf (giriş/ara/üst) tam |
| Oda sayısı | 10 | aynı tam, ±1 yarım |
| Veri türü | 5 | satıldı 5 · pasif 4 · aktif 2 |

Seçim: puanı ≥60 olan en iyi **5–8** emsal; en az 3 pasif/satıldı yoksa uyarı ("aralık geniş, güven düşük").
Danışman en az 3 emsal bırakmalı.

### 5.2 Düzeltmeler (emsale uygulanır, her biri raporda satır)

- **Tarih düzeltmesi** (§5.3) — zorunlu, otomatik.
- **Durum/tür düzeltmesi:** aktif ilan → öğrenilen pazarlık payı kadar düşür (varsayılan −%8);
  pasif ilan → son fiyat × (1 − pazarlık payı/2) (kaldırılma "satıldı" varsayımıyla, ama emin değiliz);
  satıldı → 0.
- **Nitelik düzeltmeleri** (otomatik öneri, danışman değiştirir): kat (bahçe/giriş/ara/en üst/çatı),
  cephe, asansör, otopark, site içi, yaş sınıfı, ısıtma, manzara. Başlangıç tablosu %1–%8 arası
  ofis deneyimiyle; faz 3'te ofis verisinden regresyonla kalibre.
- **Şerefiye (manuel ±%):** konu mülk için tek bir danışman girişi, gerekçe metni zorunlu, rapora yazılır.
  Yönetici onayı YOK (Mustafa'nın kararı 2026-11-24); ±%15 üstünde yalnızca ekranda uyarı ve raporda
  "yüksek şerefiye düzeltmesi" notu. Admin panosunda danışman bazlı ortalama şerefiye izlenir.

### 5.3 Tarih düzeltmesi

`düzeltilmiş fiyat = emsal fiyatı × (Endeks_bugün / Endeks_emsal tarihi)`

Endeks önceliği: (1) ofisin kendi ilçe endeksi (yeterli veri varsa, faz 3), (2) REIDIN/Endeksa ilçe
endeksi (varsa), (3) **TCMB KFE bölgesel seri** (TR10 İstanbul), (4) TÜFE (son çare, raporda uyarı).
Ek olarak tarih ağırlığı: aynı kalite emsallerde yeni olan daha ağır (§5.1).

### 5.4 Sonuç hesabı

- Ağırlıklı medyan m² fiyatı (ağırlık = benzerlik puanı); ortalama değil medyan (aykırı direnci).
- Aralık: ağırlıklı 25.–75. yüzdelik → düşük/yüksek; medyan → olası değer.
- **Güven derecesi** (A/B/C): emsal sayısı, pasif+satıldı payı, ortanca yaş (ay), yayılım (IQR/medyan).
- Beklenen satış fiyatı = olası değer; **önerilen liste fiyatı** = olası × (1 + pazarlık payı), danışman
  stratejisine göre "hızlı satış / piyasa / iddialı" üç seçenek.
- Çapraz kontrol (raporda ayrı kutu): bölge m² medyanı × net m², kira çarpanı (yıllık kira × bölge
  çarpanı, kira verisi varsa), TCMB KFE'ye göre son 12 ay bölge değişimi.

## 6. Rapor içeriği (KRB Raporu)

1. Kapak: mülk, danışman, tarih, "pazarlama analizi, SPK değerleme raporu değildir" notu.
2. Özet: değer aralığı, önerilen liste fiyatı, güven derecesi, tek cümle gerekçe.
3. Konu mülk kartı + fotoğraf.
4. Emsal tablosu: her emsal için tür, tarih, m², ham fiyat, tarih düzeltmesi, nitelik düzeltmeleri,
   düzeltilmiş m² fiyatı, puan; harita.
5. Düzeltme açıklamaları ve şerefiye gerekçesi.
6. Piyasa bağlamı: TCMB KFE bölge grafiği (24 ay), TÜFE ile reel değişim, TÜİK il/ilçe satış adedi
   trendi, bölgede aktif ilan sayısı ve ortalama ilan süresi (Fizbot'tan), arz-talep yorumu.
7. Fiyatlandırma stratejisi: 3 senaryo + "doğru fiyatın ilk 2 hafta etkisi" grafiği (KW klasiği).
8. Ek: yöntem notu, veri kaynakları, kısıtlar.

Çıktı: PDF (Türkçe, KW Platin Karma şablonu) + paylaşım linki (görüntüleme sayısı danışmana bildirilir).

## 7. Ölçülebilir hedefler

| Ölçüt | Nasıl ölçülür | Hedef (6 ay) |
|---|---|---|
| **Doğruluk (MAPE)** | Rapor "olası değer" vs gerçekleşen satış (ofis kapanışları) | ≤ %8 (Endeksa kamuya açık doğruluk beyanı yok; banka ekspertiz pratiğinde ±%10 kabul) |
| Aralık isabeti | Gerçekleşen satışın düşük–yüksek aralığına düşme oranı | ≥ %75 |
| Emsal kabul oranı | Otomatik seçilen emsallerin danışmanca tutulma oranı | ≥ %70 |
| Rapor süresi | Mülk girişi → PDF | ≤ 10 dk (bugün Excel'de 1–2 saat) |
| Kullanım | Aylık KRB raporu / aktif danışman | ≥ 4 |
| Dönüşüm | KRB sunulan portföy görüşmesinde yetki alma oranı vs sunulmayan | +10 puan |
| Veri tazeliği | Havuzdaki emsallerin ortanca yaşı | ≤ 4 ay |

Her raporun "olası değer"i saklanır; kapanış girildiğinde otomatik eşlenir → doğruluk panosu
(admin). Bu geri besleme olmadan katsayı kalibrasyonu yapılamaz.

## 8. Fazlar

**Faz 0 — Standart (1 hafta, kod yok):** KRB Standardı v1 dokümanı: emsal kuralları, düzeltme
tablosu başlangıç değerleri, rapor şablonu. Platin Karma'nın 3 deneyimli danışmanıyla 10 geçmiş satış
üzerinde elle test; MAPE taban çizgisi.

**Faz 1 — MVP (4–6 hafta):** Fizbot Excel yükleme + elle emsal girişi · otomatik seçim + puan ·
düzeltmeler + şerefiye · TCMB KFE/TÜFE tarih düzeltmesi (EVDS) · sonuç aralığı + güven · PDF rapor ·
kapanış girişi ve doğruluk takibi. PropCall içinde yeni modül (aynı kullanıcı/rol/ofis yapısı).

**Faz 2 — Veri (4 hafta):** Fizbot kurumsal API görüşmesi (yoksa Excel kalır) · ofis kapanış havuzu
(paylaşımlı) · TÜİK ilçe satış adedi aylık içe aktarım · ilan linkinden konu mülk doldurma ·
tekilleştirme · bölge havuzunun yeniden kullanımı (bir danışmanın yüklediği emsal diğerine görünür).

**Faz 3 — Kalibrasyon (sürekli):** Ofis verisiyle düzeltme katsayılarının regresyonla öğrenilmesi ·
ilçe bazlı kendi endeksimiz · pazarlık payının bölge/dönem bazlı öğrenilmesi · opsiyonel ML tahmini
(ikinci görüş olarak, emsalin yerine değil) · REIDIN/Endeksa aboneliği (MAPE'yi düşürüyorsa).

**Faz 4 — Satış aracı:** Mülk sahibi için canlı rapor linki · PropCall arama senaryosuna "ücretsiz KRB
raporu" teklifi (soğuk aramada randevu kancası) · yetki sonrası otomatik "piyasa güncellemesi" raporu
(aylık, endeks değişimi + yeni emsaller).

## 9. Kararlar ve açık noktalar

Verilen kararlar (2026-11-24):
- **Ofis kapanış verisi var** → Faz 1'e alınır: mevcut dosya içe aktarılır, MAPE taban çizgisi ve
  pazarlık payı (ilan→satış) buradan hesaplanır. Format ve alanlar (adres/mahalle, net m², kat, yaş,
  ilan fiyatı, satış fiyatı, satış tarihi) görülünce ayrıştırıcı yazılır.
- **Fizbot erişimi — hesap başına:** Excel export kullanılamaz (sayfa sayfa, kısıtlı). Tek bir ortak
  Fizbot hesabı KULLANILMAZ; her danışman Ayarlarım'da kendi Fizbot hesabını tanımlar, aramalar o
  hesapla ve o danışmanın kotasıyla yapılır (Fizbot tarafında kullanım, danışmanın normal kullanımına
  denk görünür; hesap riski kişiye dağılır; danışman ayrılınca bağ kopar). Parola saklanmaz: giriş
  akışı sonrası oturum çerezi kullanıcı başına şifreli tutulur (Vapi/Anthropic anahtarlarıyla aynı
  kasa), süresi dolunca yeniden giriş istenir. Limit: rapor başına 100 ilan, danışman başına günde 20
  arama. Toplu/gizli çekme yapılmaz; çekilen ilanlar ofis havuzuna yazılır, aynı mahallede sonraki
  rapor önce havuzdan başlar, yalnızca eksiği tazeler.
- **Fizbot kurumsal API görüşmesi** paralel açılır; adaptör katmanı sayesinde gelirse yalnızca kaynak
  değişir. Faz 2'de Hepsiemlak/Emlakjet adaptörü (Sahibinden dışarıda: otomatik erişime karşı dava
  geçmişi var).
- **Şerefiye:** danışman doğrudan uygular, onay yok (§5.2).
- **İlk teknik adım:** bir danışmanın Fizbot hesabında emsal araması sırasında arayüzün attığı
  istekleri incelemek (tarayıcı Ağ sekmesi → HAR dışa aktarım) → adaptörün arama/sayfalama/ilan
  detay uç noktaları buradan çıkar.

Açık:
1. **Ofis havuzu paylaşımı:** emsaller ofis içinde açık, kapanışlar toplulaştırılmış (öneri).
2. **Faz 0 ekibi:** sen + 3 danışman.
3. **Ücretli endeks** (REIDIN/Endeksa): Faz 3'te MAPE'ye göre.
4. **Hukuki metin:** KW TR'nin mevcut CMA/KRB sorumluluk reddi var mı?

## 10. Teknik not (PropCall içinde)

Yeni tablolar: `valuation_subjects`, `comparables` (tür, kaynak, tarih, ham/düzeltilmiş fiyat),
`valuation_reports` (girdiler, seçimler, sonuç, PDF), `index_series` (EVDS/TÜİK önbelleği),
`closings` (gerçekleşen satışlar). Fizbot Excel ayrıştırıcı sütun eşlemeyi kullanıcıya gösterir
(Fizbot şablonu değişebilir). Hesap motoru saf fonksiyon (test edilebilir), prompt/LLM yalnızca
rapor metnini yazmakta kullanılır, sayılarda değil.

## Kaynaklar

- Fizbot ürün sayfaları: [ofis.fizbot.net](https://ofis.fizbot.net/), [referans sistemi](https://fizbot.net/tr/referans-sistemi), [dijital emlak danışmanı](https://fizbot.net/tr/blog/dijital-emlak-danismani-nasil-olunur), [RE/MAX Portekiz entegrasyonu](https://tr.investing.com/news/markets/fizbot-remax-portekiz-ile-entegrasyon-anlasmas-imzalad-2469260)
- Endeksa yöntemi (röportaj/ikincil): [projemlak](https://www.projemlak.com/evinizin-gercek-degeri-endeksa-com-ile-bir-tik-uzaginizda/5102/), [haberler.com](https://www.haberler.com/evinizin-gercek-degeri-endeksa-com-ile-bir-tik-9942969-haberi/), [trakyatapu](https://trakyatapu.com/endeksa-nedir-konut-degeri-kira-getirisi-ve-yatirim-analizi-rehberi-haber-73)
- REIDIN Emlak Endeks raporları: [2025-08](https://reidin.com/wp-content/uploads/2025/09/REIDIN-EMLAK-ENDEKS_202508.pdf)
- TCMB KFE: [TCMB sayfası](https://www.tcmb.gov.tr/wps/wcm/connect/EN/TCMB+EN/Main+Menu/Statistics/Real+Sector+Statistics/Residential+Property+Price+Index/), [EVDS](https://evds3.tcmb.gov.tr/), seri kodu örneği [GitHub](https://github.com/pradixium/Pradixium-1.0/pull/13)
- TÜİK konut satış: [veri tablosu](https://tuikweb.tuik.gov.tr/PreTablo.do?alt_id=1056), ilçe örneği [Ankara](https://www.ekonomiankara.com/ankaranin-ekim-ayi-ilce-duzeyinde-konut-satis-verileri/15048)
- Emsal/düzeltme pratiği: [Denge Değerleme](https://www.dengedegerleme.com/ev-ekspertiz-degeri-nasil-hesaplanir/), [GYO değerleme raporu örneği](https://kap.org.tr/tr/api/file/download/4028328d9b827483019c003822c70df4), [DergiPark](https://dergipark.org.tr/en/download/article-file/1726674)
- KW/CMA kuralları: [KW Integrity CE Shop](https://kellerwilliamsintegrity.theceshop.com/agent-essentials/real-estate-agent-encyclopedia/comparative-market-analysis), [HouseCanary](https://www.housecanary.com/blog/how-to-do-a-cma), [RealScout](https://learn.realscout.com/academy/comparative-market-analysis/)
