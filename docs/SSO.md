# SSO — Karat (Supabase Auth) → PropCall oturumu

Karat (React PWA, Supabase Auth) kullanıcısının PropCall'a tekrar şifre girmeden
geçmesi. Karat kullanıcının **Supabase access token**'ını PropCall'a verir; PropCall
jetonu doğrular, e-postayla kullanıcıyı bulur (yoksa açar) ve **kendi oturum çerezini**
(`propcall_sid`) set eder. Sonrası normal girişle aynıdır.

Kod: `src/sso.ts` (saf mantık), `src/server.ts` (rotalar), `src/auth.ts`
(`createSessionForUser`), testler `tests/sso/sso.test.js` (`npm run test:sso`).

## Env değişkenleri

| Değişken | Zorunlu | Açıklama |
|---|---|---|
| `SUPABASE_URL` | Evet (özelliği açar) | `https://<ref>.supabase.co`. **Tanımlı değilse SSO kapalıdır**, rotalar 404 döner. JWKS: `{URL}/auth/v1/.well-known/jwks.json`, issuer: `{URL}/auth/v1`, audience: `authenticated`. |
| `SUPABASE_JWT_SECRET` | Hayır | Legacy (HS256 imzalı) Supabase projeleri için. JWKS doğrulaması başarısız olursa bu gizli anahtarla HS256 denenir. Yeni projelerde (asimetrik anahtar) gerekmez. |
| `SSO_ALLOWED_ORIGINS` | POST akışı için | Virgülle ayrılmış origin listesi, ör. `https://karat.example.com,https://app.karat.example.com`. Yalnızca bu origin'lere `Access-Control-Allow-Credentials: true` verilir. Boşsa `POST /api/auth/sso` cross-origin'den çağrılamaz (GET akışı etkilenmez). |
| `SSO_AUTO_PROVISION` | Hayır (varsayılan `1`) | `1`: kayıtlı olmayan e-posta için hesap açılır. `0`: 403 `user_not_found`. |
| `SSO_TRUST_ROLE_CLAIM` | Hayır (varsayılan kapalı) | `1` ise `app_metadata.propcall_role` claim'i (`admin`/`manager`/`agent`) kullanıcının rolünü yükseltir/düşürür ve yeni kullanıcının rolünü belirler. Kapalıyken claim yok sayılır. |

## Karat tarafı: jetonu alma

```ts
const { data } = await supabase.auth.getSession();
const accessToken = data.session?.access_token;
```

Jeton kısa ömürlüdür (varsayılan 1 saat); SSO çağrısından hemen önce alınmalı.
PropCall jetonu saklamaz — yalnızca o anda doğrular ve kendi 30 günlük oturumunu açar.

## Akış 1 — `POST /api/auth/sso` (JSON, fetch)

```ts
const r = await fetch('https://propcall.example.com/api/auth/sso', {
  method: 'POST',
  credentials: 'include',              // çerezin kabul edilmesi için şart
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ accessToken }),
});
// 200 { success:true, data:{ user, created:false } }  — mevcut kullanıcı
// 201 { success:true, data:{ user, created:true  } }  — hesap yeni açıldı
```

Hata yanıtları `{ success:false, error:<kod>, message:<Türkçe açıklama> }`:

| HTTP | `error` | Durum |
|---|---|---|
| 400 | `missing_token` | `accessToken` yok/boş |
| 400 | `missing_email` | Jetonda `email` claim'i yok |
| 401 | `invalid_token` | İmza/issuer/audience/süre hatası |
| 403 | `user_inactive` | PropCall hesabı devre dışı |
| 403 | `user_not_found` | Kayıt yok ve `SSO_AUTO_PROVISION=0` |
| 404 | `sso_disabled` | `SUPABASE_URL` tanımlı değil |
| 429 | — | IP başına 15 dk/10 başarısız deneme (login ile aynı limiter) |

Çerez `sameSite=lax` olduğu için **fetch ile set edilen çerezin sonraki
isteklerde gönderilmesi için Karat ile PropCall aynı registrable domain'de olmalı**
(ör. `karat.example.com` ↔ `propcall.example.com`). Farklı domain'lerde JSON akışı
oturum çerezini tarayıcıda kullanılabilir kılmaz — o durumda Akış 2'yi kullanın.

## Akış 2 — `GET /sso?token=...&next=/` (tarayıcı yönlendirmesi)

Karat kullanıcıyı şu adrese yönlendirir (`window.location.href = ...` veya yeni sekme):

```
https://propcall.example.com/sso?token=<accessToken>&next=/
```

PropCall jetonu doğrular, çerezi set eder ve `next`'e **302** yapar. `next`
yalnızca göreli yol olabilir (`/`, `/settings.html` …); `//evil.com`, `https://…`
gibi değerler `/`'a düşer (open redirect yok). Hata durumunda
`/login?sso_error=<kod>&next=<next>` adresine yönlendirilir; `kod` yukarıdaki
tabloyla aynıdır.

Bu akış top-level navigation olduğu için `sameSite=lax` çerez her zaman çalışır;
yine de **Karat ve PropCall'ın aynı registrable domain'in alt alanlarında olması
önerilir** (ileride `sameSite=strict`/cross-site kısıtlarında sorun çıkmasın).

Not: jeton URL'de taşındığı için tarayıcı geçmişine/proxy loglarına düşebilir.
Jeton 1 saat ömürlü olduğundan risk sınırlıdır; mümkünse Akış 1'i tercih edin.

## Akış 3 — Bearer jeton ile API (Karat yerli ekranları / mobil)

Karat'ın kendi ekranları (Capacitor uygulaması dahil) PropCall API'sini çerez
almadan, her istekte `Authorization: Bearer <Supabase access token>` başlığıyla
çağırabilir. `requireUserAuth`/`requireManager` çerez yoksa bu başlığa bakar
(`src/auth.ts` → `resolveBearer`), jetonu SSO doğrulayıcısından geçirir ve aynı
kullanıcı çözümleme/otomatik hesap açma kuralını uygular. Doğrulanan jeton 60 sn
bellekte tutulur. Geçersiz/süresi dolmuş jeton → 401 `not_authenticated`.

- Global `cors()` credentials taşımadığı için Bearer isteği her origin'den
  yapılabilir (SSO_ALLOWED_ORIGINS yalnızca çerezli `POST /api/auth/sso` için).
- Terms kapısı aynen geçerlidir: kullanıcı şartları kabul etmediyse 403
  `terms_not_accepted` döner; Karat ekranı bu durumda `POST /api/terms/accept`
  çağırmalı (ya da kullanıcıyı PropCall web'e yönlendirmeli).
- Örnek: `GET /api/campaigns` → danışmanın kampanya listesi; `GET /api/campaign?campaignId=…`.

## Kullanıcı çözümleme ve otomatik hesap açma

1. Jeton doğrulanır (JWKS → başarısızsa ve `SUPABASE_JWT_SECRET` varsa HS256).
2. `email` claim'i küçük harfe çevrilir, `getUserByEmail` ile aranır.
3. **Bulundu, aktif** → oturum açılır (`created:false`). `SSO_TRUST_ROLE_CLAIM=1` ve
   claim rolü farklıysa `setUserRole` ile güncellenir.
4. **Bulundu, pasif** → 403 `user_inactive`.
5. **Bulunamadı**, `SSO_AUTO_PROVISION` açık → `createUser` ile `agent` rolünde
   (claim güveniliyorsa claim rolü) açılır. Ad: `user_metadata.full_name` →
   `user_metadata.name` → `name` claim → e-postanın `@` öncesi. Şifre: 32 bayt
   rastgele, kullanılamaz (danışman isterse Ayarlarım → Şifre değiştir ile kendi
   şifresini koyabilir). Ardından `provisionNewUserDefaults` çalışır (admin panelinden
   kullanıcı açmakla aynı: varsayılan Vapi/ElevenLabs/Anthropic anahtarları, Vapi
   asistanı, varsayılan senaryo). `created:true`, HTTP 201.
6. `users.sso_subject` (Supabase `sub`) ve `users.sso_last_login_at` güncellenir.

## Terms kapısı

SSO ile açılan oturum normal girişten farksızdır: `terms_accepted_version`
`CURRENT_TERMS_VERSION` ile eşleşmiyorsa `/api/*` 403 `terms_not_accepted` döner ve
arayüz Kullanım Koşulları modalını açar. Yeni açılan hesaplar ilk girişte bunu görür.

## Güvenlik notları

- Jeton yalnızca `SUPABASE_URL` issuer'ından ve `authenticated` audience'ıyla kabul edilir.
- E-posta eşleşmesi tek kimlik anahtarıdır: Supabase projesinde e-posta doğrulaması
  (confirm email) **açık olmalı**, aksi halde biri başkasının e-postasıyla Supabase
  hesabı açıp PropCall'daki o hesaba girebilir.
- Rol claim'i yalnızca `SSO_TRUST_ROLE_CLAIM=1` ile etkilidir; `app_metadata` istemci
  tarafından değiştirilemez (Supabase service role gerekir), `user_metadata` ise
  değiştirilebilir — bu yüzden rol asla `user_metadata`'dan okunmaz.
