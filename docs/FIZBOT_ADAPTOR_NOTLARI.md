# Fizbot emsal adaptörü — teknik notlar

Kaynak: Mustafa'nın kendi Fizbot hesabından 2026-11-24 tarihli HAR kaydı (Maltepe'de harita
araması, 3 sayfa, 1 ilan detayı). Kişisel veriler (ilan sahibi/emlakçı ad-telefonları) bu nota
alınmadı ve adaptör tarafından SAKLANMAYACAK.

## Erişim modeli

- Uç nokta: `POST https://zeus.fizbot.net/graphql` (GraphQL, operationName + variables).
- Kimlik: oturum çerezi (HTTP-only; HAR'da ayrı Authorization başlığı yok). Ek başlıklar
  `x-app-platform`, `x-app-version` (arayüz sürümünü taklit etmek gerekir; değerleri HAR'da).
- Her danışman kendi hesabıyla (plan §9). Fizbot girişi parolasız: telefon + WhatsApp/SMS tek
  kullanımlık kod. Adaptör akışı: Ayarlarım → "Fizbot'a bağlan" → telefon → kod gönderme isteği →
  danışman kodu uygulamaya yazar → giriş tamamlanır → oturum çerezi danışman başına şifreli saklanır
  (Vapi/Anthropic anahtar kasası). Saklanan parola yok. Çerez süresi dolunca "bağlantı yenile"
  uyarısı, aynı akış. Giriş istekleri (kod isteme / kod doğrulama) ve çerez adı+süresi HAR'da yok →
  ikinci kayıtta.
- Telemetri (sentry, amplitude, cloudflare rum) adaptörde çağrılmaz.

## Arama: `LISTING_DISCOVERY_SEARCH_PAGINATION`

Değişkenler (HAR'daki hal):
```json
{"pagination":"SIMPLE","page":1,"first":100,
 "filter":{"bounds":{"north":..,"south":..,"east":..,"west":..},"status":"ACTIVE","type_id":[80001]},
 "order":{"column":"FOLLOWED_AT","sort":"ASC"}}
```
- Filtre harita sınır kutusu ile; mahalle filtresi UI'da varsa ayrıca kaydedilmeli. Konu mülk için
  pin etrafında ~600 m kutu yeterli (plan §5.1 mesafe puanı 1 km'de 0).
- `status`: HAR'da yalnızca `ACTIVE`. Pasif/yayından kalkmış için değer bilinmiyor (UI'da
  "pasif" filtresiyle ikinci kayıt gerekir). İlan detayında `status='tired'` görüldü → Fizbot'un
  durum sözlüğü büyük ihtimalle `fresh` (yeni aktif), `tired` (uzun süredir piyasada), `expired`
  (yayından kalkmış), `transaction` (işlem/satış).
- `type_id`: 80001 = Daire (type_group 70001 Daireler). tenure 10001 Satılık, 10002 Kiralık —
  arama sonucunda kiralıklar da geldi (300'ün 43'ü), tenure filtresi eklenmeli.
- Sayfa başına 100; `pageInfo.simple_has_more`. Rapor başına en fazla 1 sayfa (plan limiti 100).

Dönen özet alanlar (node): `id, room, livingroom, bathroom, county, district, m2_price, pricing_ratio,
pricing_ratio_percentage, days_on_market, competition_total, competition_rank, published_at,
unpublished_at, area, price, tenure{}, type{}, age_group{}`.
→ Puanlama için eksik: kat, net/brüt m², yaş (yıl), koordinat. Bunlar detayda.

## İlan detayı: `VIEW_LISTING_DETAIL` (id ile)

Kullanılacak alanlar: `price, area, net_area, gross_area, room_count, living_room_count, floor,
total_floor, bathroom_count, age, construction_year, latitude, longitude, published_at,
unpublished_at, status, county, district, source ('Sahibinden TR'), source_listing_no, tenure, type,
contact_type (Sahibinden/Emlakçı)`.
`analytics[]`: `first_price, m2_price, days_on_market, price_change_count, price_change_rate,
avg_m2_price_fresh/tired/expired/transaction, cnt_similars_fresh/tired/expired, location_m2_price,
avg_suggested_m2_price(_min/_max)` — Fizbot'un kendi emsal istatistiği; **çapraz kontrol** olarak
raporda "Fizbot bölge m² ortalaması" satırı (kaynak belirtilerek).
`listingMeta`: ilan URL'si alınır; **ad/telefon/ofis alanları ATILIR** (KVKK).
`duplicatesPaginated`: Fizbot'un tekilleştirmesi — aynı mülkün diğer ilanları; emsal tekilleştirmede
birincil kaynak, bizim mahalle+m²+kat kuralı yedek.

## Fiyat geçmişi: `VIEW_LISTING_HISTORY` (id)

`listing_history[]: type (PRICE|PUBLISH|UNPUBLISH), old_value, new_value, created_at`.
→ Pasif ilan için **son fiyat ve kaldırılma tarihi** buradan; tarih düzeltmesi bu tarihe göre.
Fiyat indirimi sayısı/oranı "pazarlık payı" öğreniminde ek sinyal.

## Fizbot'un kendi emsal setleri

`VIEW_LISTING_ANALYTICS` sorgusunda `similars_detail_fresh / _tired / _expired / _transaction`
(@include bayraklı) alanları var; HAR yanıtında dizi gelmedi (bayraklar true olsa da). Ya yanıt
kesildi ya da bu hesap planında kapalı. İkinci kayıtta kontrol edilecek. Gelirse: konu mülke en
yakın mevcut bir ilanın "benzerleri" tek çağrıda alınır → arama + 100 detay yerine 1 + ~20 çağrı.
`avg_m2_price_transaction` alanı Fizbot'ta işlem (satış) verisi olduğunu gösteriyor — kaynağı
(kullanıcı beyanı?) sorulmalı.

## Çağrı bütçesi (rapor başına)

1 arama (≤100 özet) → ön filtre (m² ±%20, satılık, daire) → en iyi ~25 aday için detay + geçmiş
(2 çağrı/ilan) ≈ 50 çağrı, aralarına 1–2 sn bekleme → ~1,5 dk. İnsan kullanımıyla aynı mertebe.
Çekilen her ilan havuza yazılır (`comparables`), aynı mahallede sonraki rapor önce havuzdan başlar,
yalnızca `published_at`/fiyat tazeliği için detayları yeniler.

## İkinci HAR (2026-11-24, giriş + pasif arama + benzerler) — sonuçlar

**Giriş (parolasız, OTP):**
1. `RETRIEVE_ONE_TIME_PASSWORD` vars `{channel:"SMS"|"WHATSAPP", cell_phone:"+90…"}` → `{status:"SMS_SENT"}`
2. `LOGIN_MUTATION` vars `{cell_phone, password:<tek kullanımlık kod>}` → `{token_type:"Bearer",
   access_token:<JWT>, refresh_token, expires_in:2592000}` → **30 gün** geçerli; `exp` JWT içinde.
   Adaptör: access_token + refresh_token kullanıcı başına şifreli; `exp` yaklaşınca refresh (mutasyon
   adı HAR'da yok, denenecek; olmazsa 30 günde bir "Fizbot bağlantısını yenile" OTP akışı).
   İstekler `Authorization: Bearer` ile (HAR Chrome tarafından temizlenmiş, auth/cookie görünmüyor;
   JWT dönen standart desen). Girişten sonra arayüz `CURRENT_USER_QUERY` (me: id, ad, e-posta,
   cell_phone, office) çağırıyor → bağlantı doğrulama ve danışman eşlemesi için kullanılır.

**Pasif ilan araması:** `status:"EXPIRED"` + `expired_at:{min,max}` (tarih aralığı ZORUNLU gibi,
UI son 1/15 gün seçtiriyor; adaptör 12 ay verir). Harita modunda `LISTING_DISCOVERY_SEARCH`
(first 1500) yalnızca `id, latitude, longitude, tenure` döner (800+674 kayıt tek çağrıda); ardından
`GET_LISTING_DETAIL_QUICK_VIEW {listingIds:[…]}` toplu özet verir: `price, area, floor, room,
livingroom, days_on_market, unpublished_at, source, county, district, latitude, longitude,
cnt_similars_fresh/tired, pricing_ratio`. Yani: 1 arama + N/… toplu hızlı görünüm → ayrıntı için
detay çağrısı yalnızca seçilen emsallere.

**Mahalle filtresi yok** — UI Google Places ile haritayı konuma kaydırıyor, filtre yine `bounds`.
Adaptör konu mülk pininden kutu üretir; `district` alanıyla sonuçları mahalleye kırpar.

**Fizbot'un benzerleri (emsalleri) GELİYOR:** `VIEW_LISTING_ANALYTICS` → `analytics[0].
similars_detail_fresh / _tired / _expired / _inc_capt` (her biri ≤10 ilan, tam detay alanlarıyla:
net/brüt m², kat, yaş, oda, fiyat, tarih, koordinat, source). `_transaction` boş — Fizbot'ta
gerçekleşen işlem verisi yok (Mustafa teyit etti). → Rapor akışı: konu mülke en yakın/benzer bir
Fizbot ilanı bulunur (ya da danışman konu mülkün kendi ilanını seçer) → tek çağrıda ~20–30 hazır
emsal + Fizbot'un m² ortalamaları. Arama+quick view yalnızca havuzu genişletmek için.

**Sözlükler:** `DICTIONARIES(parent_id:"TENURE")`, `RETRIEVE_TYPE_GROUPS_WITH_TYPES` (80001 Daire,
80002 Stüdyo, 80003 Çatı/Penthouse…), `GET_COUNTRY_SOURCES` (portal listesi).

**Çağrı bütçesi (revize):** benzer-ilan yolu 3–4 çağrı; havuz genişletme yolu 1 arama + 1–3 quick
view + ≤25 detay ≈ 30 çağrı. HAR'daki `UPDATE_USER_LAST_ACTIVITY`, `LISTING_VIEW_ACTION`, lead,
bildirim, freshchat, amplitude çağrıları adaptörde YAPILMAZ.

Kalan bilinmeyen: refresh token mutasyonunun adı (ilk denemede bulunamazsa 30 günlük OTP yenileme).
