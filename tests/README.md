# PropCall AI — E2E Testleri (Playwright)

Testler **doğrudan staging deploy'una karşı** çalışır (yerel/dockerized bir sunucu
başlatmaz). Bu yüzden gerçek ağ/deploy davranışını test eder, ama bazı rotalar
**kasıtlı olarak hiçbir spec'te çağrılmaz** — aşağıya bakın.

## Çalıştırma

```bash
npm run test
```

İlk kullanımdan önce bir kere:
```bash
npx playwright install chromium
```

`tests/.env.test` dosyasında `STAGING_URL`, `STAGING_TEST_EMAIL`,
`STAGING_TEST_PASSWORD` tanımlı olmalı (gitignore'da, repoya girmez).

## Nasıl çalışır

- `globalSetup.ts` bir kez login olup session cookie'sini
  `tests/.auth/staging.json`'a kaydeder — her spec bunu yeniden kullanır, her testte
  tekrar login yapılmaz.
- Testler sıralı çalışır (`workers: 1`) — aynı staging DB'sini paylaştıkları için
  paralel çalıştırmak veri çakışmasına yol açar.
- Her spec kendi oluşturduğu test verisini (`E2E Test ...`, `Stage Test ...` gibi
  benzersiz isimlerle) test sonunda API üzerinden siler.

## ⚠️ Kasıtlı olarak test EDİLMEYEN rotalar

Staging'de gerçek Vapi/Twilio anahtarları yapılandırılmışsa aşağıdaki rotalar
**gerçek para harcayan/gerçek insanlara ulaşan** aksiyonlar tetikler. Hiçbir test
dosyası bunları çağırmaz:

| Rota | Neden tehlikeli |
|---|---|
| `POST /api/call` | Gerçek bir Vapi telefon araması başlatır |
| `POST /api/campaign/start`, `/resume` | Kampanyadaki herkesi gerçekten aramaya başlar |
| `POST /api/leads/:id/messages` (channel: TWILIO) | Gerçek WhatsApp mesajı gönderir |
| `POST /api/whatsapp/campaigns/:id/send` | Toplu gerçek WhatsApp mesajı gönderir |
| `POST /api/whatsapp/templates/:id/submit` | Gerçek, geri alınamaz bir Meta/Twilio onay başvurusu |
| `POST /api/whatsapp/personal/connect` | Gerçek bir kişisel WhatsApp hesabına QR-eşleştirme başlatır |

Kampanya testleri sadece `POST /api/campaign/load` (draft oluşturma) seviyesinde
durur. Akıllı Plan testleri, oluşturduğu planı **hemen `paused` durumuna çeker**
(scheduler sadece `status='active'` planları tetikler) — bu, planın gün/saat
ayarından bağımsız olarak otomatik tetiklenme riskini sıfırlar.

## Motor testi — `tests/engine/` (gerçek arama YOK)

Kampanya motorunun tekrar arama kuralları (sonuca göre bekleme, günlük tavan, toplam
deneme, "Yeniden çalıştır" dahil kişi başına ömür boyu 3 çevirme tavanı (`attempt-cap`),
sağlayıcı hatası sigortası, 30 gün "görüşülmüş" ve 7 gün "aranmış" sistem
geneli soğumaları — kampanyanın kendi tekrarlarının 7 gün kuralına takılmadığı dahil) **staging
konteynerinin içinde**, derlenmiş `/app/dist` motoru ve gerçek staging Postgres'i ile
uçtan uca sürülür. Vapi katmanı o süreçte sahteyle değiştirilir (`createVapiCall` sahte
id döner), bu yüzden telefon hiç çalmaz. Test kendi kampanyasını ve sahte arama
satırlarını (`vapi_call_id LIKE 'fake_%'`) sonunda siler.

```bash
bash tests/engine/run-on-staging.sh     # ENGINE_TEST_OK bekle
```

Motor iç durumuna `src/campaign.ts` → `__engineTestHooks` ile erişir; üretim kodu bunu
kullanmaz. Playwright suite ile aynı anda ÇALIŞTIRMAYIN (aynı test kullanıcısının "en son
kampanyası" değişir, UI spec'leri yanlış kampanyayı görür).

## SSO birim testleri — `tests/sso/` (ağ ve DB YOK)

Karat → Supabase jetonu → PropCall oturumu akışının saf mantığı (`src/sso.ts`:
jeton doğrulama sonucu → kullanıcı bulma/otomatik açma/rol claim'i, `next`
yolu temizleme) sahte bağımlılıklarla `node:test` üzerinden sürülür. Staging'de
`SUPABASE_URL` tanımlı olmadığında rotalar 404 döndüğü için Playwright'ta test edilmez.

```bash
npm run test:sso      # tsc && node --test tests/sso/sso.test.js
```

Ayrıntı: `docs/SSO.md`.

## Arayüz (tarayıcı) testleri — `ui-*.spec.ts`

API testlerinden farklı olarak bunlar gerçek tarayıcıyı sürer: dosya seçer, form
doldurur, sekme değiştirir, mobil ekranda menüyü açar, giriş/çıkış yapar. Her
ekranda yakalanmamış JS hatası ve `console.error` de sayılır (`trackPageErrors`).

- Yardımcılar `tests/helpers/ui.ts`: `openApp` (session yanıtı + Bugün ekranı dolana
  kadar bekler — `switchTab` fonksiyonunun varlığı kurulumun bittiğini GÖSTERMEZ),
  `waitCampaignLoaded`, `writeTempCsv`.
- `ui-auth.spec.ts` ortak oturumu bozmamak için kendi bağlamında ayrıca giriş yapar.
- Yalnızca arayüz testleri:
  `npx playwright test -c tests/playwright.config.ts tests/e2e/ui-*.spec.ts`
- Lansman planı ve otomasyonun kapsamadığı manuel kontroller: `docs/URUNLESME_TEST_PLANI.md`.

## Yeni bir özellik test etmek istediğinizde

1. `tests/e2e/` altına yeni bir `*.spec.ts` dosyası ekleyin (ya da mevcut bir
   dosyaya test ekleyin).
2. Yukarıdaki tabloda olmayan, "pure DB/UI" rotaları kullanın.
3. `tests/helpers/apiHelpers.ts`'teki yardımcıları kullanın/genişletin — her test
   kendi verisini temizlemeli.
4. `npm run test` ile çalıştırıp yeşil olduğunu doğrulayın.
