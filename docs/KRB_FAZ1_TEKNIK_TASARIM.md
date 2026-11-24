# KRB Modülü — Faz 1 Teknik Tasarım

Tarih: 2026-11-24 · Bağlı dokümanlar: KRB_DEGERLEME_PLANI.md (ürün), FIZBOT_ADAPTOR_NOTLARI.md (API)

## 0. Ofis kapanış verisi — ne elimizde var (Databank 2025+2026 ayrıştırması)

| Alan | Dolu kayıt (1.403 satılmış konut) |
|---|---|
| Fiyat | 1.403 |
| Oda | 1.267 |
| m² (net ya da brüt×0,85 ya da belirsiz) | 1.240 |
| TL/m² hesaplanabilen | 1.228 |
| Bina yaşı | 208 |
| Kat | 209 |
| Asansör / otopark | 477 / 363 |

Tarih ay hassasiyetinde (gün hanesi anlamsız). İlçe ve mahalle var, adres serbest metin.
2025+2026 daire medyan TL/m²: Beşiktaş 165 bin (n 220), Sarıyer 146 bin (166), Şişli 107 bin (135),
Kadıköy 172 bin (84). Yalnızca 2026: Beşiktaş 195 bin, Sarıyer 176 bin — bir yılda ~%20 artış,
tarih düzeltmesinin neden zorunlu olduğunun kanıtı. Beşiktaş aylık medyanı n<15 ile 140–300 bin
arasında zıplıyor → ofis verisinden kendi endeksimizi çıkarmak Faz 1'de MÜMKÜN DEĞİL, TCMB KFE
kullanılacak; ofis verisi doğruluk ölçümü ve pazarlık payı için.

Eksik: kapanışların **ilan fiyatı** yok → ilan→satış pazarlık payı Databank'tan ölçülemez. Faz 1'de
bölge varsayılanı (%8) kullanılır; danışman kapanış girerken "ilan fiyatı" alanı zorunlu olur,
6 ayda gerçek oran birikir. Alternatif: 2026 kapanışlarını Fizbot pasif ilanlarıyla adres+m²
eşleştirip ilan fiyatını geri bulmak (Faz 2 denemesi).

## 1. Mimari

PropCall içinde yeni modül, aynı Express/Postgres/Railway. Üç katman:

```
[Kaynak adaptörleri]  FizbotAdapter · ManualAdapter · OfficeClosingsAdapter · (Faz 2: PortalAdapter)
        │  Comparable[] (ortak şema)
[Değerleme motoru]    selectComparables → adjust → aggregate → confidence   (saf fonksiyonlar, test edilebilir)
        │  ValuationResult
[Rapor]               HTML şablon → PDF (puppeteer) + paylaşım linki; metin yorumları LLM (sayılar değil)
```

Dizin: `src/krb/` (adapters/, engine/, report/, routes.ts), `public/krb.html` + `public/krb.js`.

## 2. Veri modeli (Postgres)

```sql
krb_subjects        id, user_id, created_at, mahalle, ilce, lat, lng, net_m2, brut_m2, oda, kat, toplam_kat,
                    bina_yasi, cephe, asansor, otopark, site, manzara, durum, notlar, fizbot_listing_id (ops.)
krb_comparables     id, office_id, source ('fizbot'|'manual'|'closing'), source_ref (fizbot id / closing id),
                    kind ('active'|'passive'|'sold'), tenure, lat, lng, ilce, mahalle, net_m2, brut_m2, oda,
                    kat, toplam_kat, bina_yasi, asansor, otopark, site, price, first_price, price_date
                    (ilan/kaldırılma/satış tarihi), published_at, unpublished_at, days_on_market,
                    source_url, fetched_at, raw jsonb (kişisel veri AYIKLANMIŞ)
krb_closings        id, office_id, user_id (ops.), ilce, mahalle, adres, net_m2, oda, kat, bina_yasi,
                    list_price (ops.), sale_price, sale_month, imported_from ('databank'|'manual'),
                    linked_subject_id (ops., doğruluk eşlemesi)
krb_reports         id, subject_id, user_id, created_at, version, inputs jsonb (seçilen emsaller,
                    düzeltmeler, şerefiye, pazarlık payı, endeks değerleri), result jsonb (aralık, olası,
                    liste önerisi, güven), pdf_url, share_token, viewed_count
krb_index_series    series_code, period (YYYY-MM), value, fetched_at   -- EVDS önbelleği
krb_source_tokens   user_id, source ('fizbot'), access_token_enc, refresh_token_enc, expires_at,
                    fizbot_user_id, office_name, connected_at
```
Ofis = users.office alanı (mevcut yapı; yoksa Faz 1'de tek ofis varsayımı, office_id = 'platin-karma').

## 3. Fizbot adaptörü (`src/krb/adapters/fizbot.ts`)

- **Bağlan:** `POST /api/krb/fizbot/otp {phone, channel}` → RETRIEVE_ONE_TIME_PASSWORD;
  `POST /api/krb/fizbot/connect {phone, code}` → LOGIN_MUTATION → token'lar AES ile şifrelenip
  `krb_source_tokens`'a; ardından CURRENT_USER_QUERY ile doğrulama ve ofis adı. `DELETE …/fizbot`
  bağlantıyı koparır.
- **Yenileme:** `expires_at - 3 gün` geçince refresh denemesi (mutasyon adı araştırılacak; bulunamazsa
  UI'da "Fizbot bağlantısını yenile" rozeti, OTP akışı tekrar).
- **Emsal getir** `fetchComparables(subject)`:
  1. Konu mülkün pininden ±600 m kutu; `LISTING_DISCOVERY_SEARCH` status ACTIVE (type 80001, tenure
     satılık) + aynı kutuda EXPIRED (expired_at son 12 ay) → id/koordinat listeleri.
  2. Mesafe ve (varsa) district ile ön eleme → en yakın 60 id → `GET_LISTING_DETAIL_QUICK_VIEW`
     toplu (price, area, floor, room, unpublished_at, days_on_market).
  3. m² ±%20 ve satılık filtresinden geçen ≤25 ilan için `VIEW_LISTING_DETAIL` (net/brüt, yaş, kat,
     toplam kat) + `VIEW_LISTING_HISTORY` (pasifler için son fiyat ve kaldırılma tarihi).
  4. Konu mülke en benzer aktif ilan varsa `VIEW_LISTING_ANALYTICS` → `similars_detail_*` ile
     havuzu zenginleştir, `avg_m2_price_*` değerlerini "Fizbot bölge ortalaması" olarak sakla.
  5. Hepsi `krb_comparables`'a upsert (source_ref ile). Toplam ≤ ~35 çağrı, çağrılar arası 800–1500 ms.
- **Havuz önceliği:** aynı mahallede son 14 gün içinde çekilmiş emsal varsa adım 1–3 atlanır,
  yalnızca aktiflerin fiyatı tazelenir (quick view).
- **Kota:** danışman başına günde 20 getirme; aşımda havuzla devam, uyarı.
- **Atılan alanlar:** listingMeta.contact_* (ad, telefon, ofis), users, my_calls, images (yalnızca
  ilk görsel URL'si kalır).
- **Kırılganlık:** GraphQL sorgu metinleri sabit dosyada (`fizbot.queries.ts`), HAR'dan birebir;
  Fizbot şema değiştirirse adaptör hata döner, motor manuel/havuz kaynağıyla çalışmaya devam eder.

## 4. Değerleme motoru (`src/krb/engine/`)

Saf fonksiyonlar; girdi Subject + Comparable[] + IndexSeries + Params, çıktı ValuationResult.

- `score(subject, comp)` → 0–100 (plan §5.1 ağırlıkları; parametre dosyasında, kalibre edilebilir).
- `selectComparables(scored, {min:3, max:8, threshold:60})`; pasif+satılmış < 3 ise güven düşürülür.
- `timeAdjust(comp, index)` → `price × index[now] / index[comp.price_date]`; seri önceliği plan §5.3.
- `kindAdjust(comp, params)` → aktif: ×(1−pazarlık payı); pasif: ×(1−pazarlık payı/2); satılmış: ×1.
- `featureAdjust(subject, comp, table)` → kat, cephe, asansör, otopark, site, yaş sınıfı, ısıtma,
  manzara; her kalem {ad, yüzde, gerekçe} olarak döner (rapor satırı).
- `aggregate(adjusted)` → ağırlıklı medyan TL/m², ağırlıklı 25/75 yüzdelik, × net m².
- `applyPremium(result, serefiyePct)` → ±%, gerekçe zorunlu, >%15 uyarı etiketi.
- `confidence(selected)` → A/B/C (sayı, tür karışımı, ortanca yaş, IQR/medyan).
- `crossChecks(subject, pool, fizbotAvg, closings)` → bölge medyanı×m², Fizbot ortalaması, ofis
  kapanış medyanı (aynı ilçe, son 6 ay, tarih düzeltmeli).

Testler: `tests/krb/engine.spec.ts` — sabit emsal setleriyle beklenen çıktı; Databank'tan 20 gerçek
kapanış "altın set" (adresler maskeli).

## 5. Endeks servisi (`src/krb/index.ts`)

EVDS API (`EVDS_API_KEY` env): seriler TP.KFE.TR (ülke), İstanbul bölge serisi (TR10 — kodu EVDS'de
doğrulanacak), TÜFE (TP.FG.J0). Aylık cron ile `krb_index_series` güncellenir; anahtar yoksa modül son
önbellekle çalışır ve raporda "endeks güncel değil" uyarısı basar. Kayıt: https://evds3.tcmb.gov.tr
(ücretsiz, Mustafa'nın hesabı).

## 6. API uçları

```
POST /api/krb/subjects                      konu mülk oluştur
POST /api/krb/subjects/:id/comparables/fetch   Fizbot'tan getir (kota kontrollü)
GET  /api/krb/subjects/:id/comparables      havuz + puanlar
POST /api/krb/subjects/:id/comparables      manuel emsal ekle
POST /api/krb/subjects/:id/valuate          {selectedIds, overrides, serefiye} → sonuç (kaydetmez)
POST /api/krb/subjects/:id/reports          sonucu rapor olarak kaydet + PDF üret
GET  /api/krb/reports/:id/pdf · GET /krb/r/:shareToken (herkese açık görünüm)
POST /api/krb/closings/import (xlsx)  ·  POST /api/krb/closings  ·  GET /api/krb/accuracy (admin)
POST /api/krb/fizbot/otp · POST /api/krb/fizbot/connect · DELETE /api/krb/fizbot
```
Yetki: mevcut requireUserAuth; kapanış içe aktarımı ve doğruluk panosu admin.

## 7. Ekranlar (public/krb.html)

1. **KRB listesi** — raporlarım, güven rozeti, "yeni KRB".
2. **Konu mülk** — harita pin (Leaflet/OSM, Google anahtarı gerekmez) + form; "Fizbot ilan linkinden
   doldur" (Faz 2).
3. **Emsaller** — harita + tablo; tür rozeti (aktif/pasif/satıldı), puan, tarih, ham/düzeltilmiş
   TL/m²; otomatik seçim işaretli, danışman değiştirir; çıkarma nedeni seçmeli.
4. **Düzeltmeler** — kalem bazlı yüzde kaydırıcıları (varsayılanlar dolu), şerefiye alanı + gerekçe.
5. **Sonuç** — aralık, olası değer, liste fiyatı 3 senaryo, güven, çapraz kontrol kutusu, KFE
   24 ay grafiği; "Raporu oluştur".
6. **Ayarlarım → Fizbot bağlantısı** — telefon, kanal (SMS/WhatsApp), kod; durum ve süre.

Mustafa'nın ilk deneme geri bildirimi (2026-11-24, staging; bağlantı ve getirme çalıştı): süreç
"smooth ve gözlemlenebilir" değil → ürün ekranlarında ZORUNLU: butonlara basıldığında anında durum
(devre dışı + dönen simge), OTP adımlarında onay mesajı ("kod gönderildi → kodu gir → bağlandı ✓"),
emsal getirmede ilerleme göstergesi (arama → hızlı görünüm → detay 12/25 → havuz) ve bitişte özet.
Kaynak filtresi: varsayılan yalnızca Sahibinden (diğer portallar kopya); ekranda kaynak seçimi.

## 8. Rapor

HTML şablon (`src/krb/report/template.ts`) → puppeteer PDF (Railway'de chromium; alternatif:
Vapi/ElevenLabs gibi dış servis yok, kendi konteyner). İçerik plan §6. Serbest metin bölümleri
(özet gerekçe, piyasa yorumu) claude-haiku ile, girdisi yalnızca hesaplanmış sayılar; sayı üretmesi
yasak, çıktı regex ile sayı tutarlılığına karşı denetlenir.

## 9. Güvenlik / KVKK

- Fizbot token'ları kullanıcı başına AES-256-GCM (mevcut anahtar kasasıyla aynı yöntem).
- Emsal kayıtlarında kişi adı/telefon yok; ilan URL'si var (kamuya açık).
- Kapanış verisinde mülk sahibi bilgisi yok (Databank'ta da yok). Adres mahalle+site/apartman
  düzeyinde; rapora yalnızca mahalle + emsal numarası yazılır, tam adres yazılmaz.
- Paylaşım linki rastgele token, süreli (90 gün), danışman iptal edebilir.

## 10. İş kırılımı ve süre (tek geliştirici, PropCall bakımı paralel)

| # | İş | Süre |
|---|---|---|
| 1 | Şema + migrasyon, Databank içe aktarıcı (2025–2026), admin doğruluk panosu iskeleti | 3 gün |
| 2 | Fizbot adaptörü: bağlan/OTP, token kasası, emsal getirme, havuz, kota; staging'de gerçek hesapla test | 5 gün |
| 3 | Motor + testler (altın set) + parametre dosyası | 4 gün |
| 4 | EVDS endeks servisi + cron | 1 gün |
| 5 | Ekranlar 1–5 + Ayarlar Fizbot bölümü | 6 gün |
| 6 | Rapor şablonu + PDF + paylaşım | 3 gün |
| 7 | Faz 0 ölçümü: 20 kapanış ile MAPE, parametre ayarı, bulgular | 2 gün |
| | **Toplam** | **~24 iş günü (5 hafta)** |

## 11. Faz 0 (kodsuz, hemen): taban çizgisi

20 kapanış seç (2026, Beşiktaş/Sarıyer/Şişli/Kadıköy, m² ve oda dolu). Her biri için danışman
Fizbot'ta bugünkü emsallerle elle KRB yapar; satış fiyatı ay bazında KFE ile bugüne taşınır;
MAPE hesaplanır. Bu, motorun hedefi (≤%8) gerçekçi mi sorusunu 2 günde cevaplar ve danışmanların
"hangi emsali neden seçtiği" düzeltme tablosunun ilk değerlerini verir.

## 12. Kararlar (Mustafa, 2026-11-24)

- **Harita: Leaflet + OpenStreetMap**, adres arama Nominatim. Memnun kalınmazsa Google'a (ücretli)
  geçilir; harita katmanı soyutlanır (tek dosya `public/krb-map.js`).
- **Emsal alanı haritada ÇİZİLİR** (Leaflet-Geoman ya da Leaflet.draw ile çokgen/dikdörtgen):
  danışman konu mülkün pinini koyar, emsal aranacak alanı elle çizer (sokaklar arası, cadde
  sınırı, site). Akış: çokgen → sınır kutusu Fizbot `bounds` filtresine → dönen ilanlar
  point-in-polygon ile çokgene kırpılır → puanlamada mesafe yine pinden ölçülür. Çokgen
  `krb_subjects.search_area` (GeoJSON) olarak saklanır, raporda haritayla basılır ("emsaller bu
  alandan seçildi"). Çizim yoksa varsayılan: pin etrafında 600 m daire. Aynı alanı tekrar
  kullanmak için "alanı kaydet" (ofis havuzunda isimli alanlar: "Etiler üst", "Bebek sahil").
- **PDF: Chromium (puppeteer)**, konteyner büyümesi kabul.
- **Faz 0 (taban çizgisi) danışmansız**, Mustafa + Claude yürütür: 20 kapanış seçilir, Fizbot'tan
  bugünkü emsallerle motor çalıştırılır, KFE ile taşınan satış fiyatıyla MAPE ölçülür.

## 13. EVDS erişimi (doğrulandı 2026-11-24)

Eski `evds2…/service/evds` adresi kapalı (302 → evds3). Çalışan biçim:
```
GET https://evds3.tcmb.gov.tr/igmevdsms-dis/series=TP.KFE.TR10&startDate=01-01-2026&endDate=24-11-2026&type=json
Header: key: <EVDS_API_KEY>
→ {"totalCount":10,"items":[{"Tarih":"2026-1","TP_KFE_TR10":"196.70000000"}, …]}
```
Seriler: `TP.KFE.TR` (Türkiye), `TP.KFE.TR10` (İstanbul), `TP.FG.J0` (TÜFE; aylık için frequency
parametresi ayarlanacak). Anahtar prod ve staging'de `EVDS_API_KEY` olarak tanımlı.
