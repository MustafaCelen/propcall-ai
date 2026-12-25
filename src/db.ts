import { Pool } from 'pg';
import { initKrbSchema } from './krb/schema';
import { initPracticeSchema } from './practice/schema';

// max:3 önceden Neon serverless'in düşük bağlantı limitine karşı savunmaydı — proje o
// zamandan beri Railway'in kendi (self-hosted tarzı) Postgres'ine taşındı, sunucunun
// gerçek max_connections'ı 100 (doğrulandı: `SHOW max_connections`). 3 bağlantıyla tek
// danışmanla test ederken sorun çıkmıyordu ama çok-kiracılı hedefte (aynı anda onlarca
// danışman arama başlatıp kampanya çalıştırınca) bu doğrudan darboğaz olurdu — her arama
// başlatma + kampanya tick döngüsü (campaign.ts, TÜM kullanıcıların aktif kampanyalarını
// aynı global interval'da işler) birkaç sorgu gerektiriyor, 3 bağlantı hızla kuyruğa
// girer, connectionTimeoutMillis'e (10sn) takılıp arama başlatma hataları üretebilirdi.
// 20, sunucunun 100'lük tavanında bolca pay bırakıyor (Railway'in kendi yönetim
// bağlantıları + elle SSH/debug bağlantıları için).
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /localhost|@db:/.test(process.env.DATABASE_URL ?? '')
    ? false
    : { rejectUnauthorized: false },
  max: 20,
  idleTimeoutMillis:     30_000,
  connectionTimeoutMillis: 10_000,
});

// Bağlantı sunucu tarafında (deploy, bakım, geçici ağ kesintisi vb.) koparsa pool 'error'
// fırlatır. İşlenmezse Node süreci çöker — bu hatayı yakala ve yoksay (havuz zaten
// bağlantıyı bir sonraki sorguda yeniden kurar).
pool.on('error', (err) => {
  console.warn('[DB] Pool bağlantı hatası (yeniden denenecek):', (err as Error).message);
});

const INIT_RETRIES    = 8;
const INIT_RETRY_MS   = 2_000; // Neon uç noktası genellikle 1-3 sn içinde uyanır

export async function initDb(): Promise<void> {
  const ddl = `
    -- Danışman (consultant) hesapları — çok kiracılı (multi-tenant) mimarinin temeli.
    -- password_hash formatı: "N:r:p:saltHex:hashHex" (scrypt, bkz. src/auth.ts).
    CREATE TABLE IF NOT EXISTS users (
      id                     TEXT PRIMARY KEY,
      email                  TEXT UNIQUE NOT NULL,
      password_hash          TEXT NOT NULL,
      name                   TEXT,
      role                   TEXT NOT NULL DEFAULT 'agent', -- 'agent' | 'admin'
      is_active              BOOLEAN NOT NULL DEFAULT true,
      vapi_api_key_enc       TEXT,
      vapi_public_key        TEXT,  -- tarayıcıdan sesli test için — private key'den farklı, açığa çıkması güvenli
      vapi_phone_number_id   TEXT,
      vapi_assistant_id      TEXT,
      vapi_server_secret_enc TEXT,
      elevenlabs_api_key_enc TEXT,
      anthropic_api_key_enc  TEXT,
      max_concurrent_calls   INT NOT NULL DEFAULT 3,
      calling_hours_start    INT DEFAULT 10,  -- 0-23, NULL = sınır yok; yeni hesap 10-20 (Mustafa, 2026-12-25)
      calling_hours_end      INT DEFAULT 20,  -- 0-23, NULL = sınır yok
      elevenlabs_cost_per_1k NUMERIC,  -- $/1000 karakter, NULL = kullanıcı henüz girmedi
      balance_try            NUMERIC NOT NULL DEFAULT 0,  -- jeton bakiyesi (TL) — 1 jeton = 1 TL
      last_login_at          TIMESTAMPTZ,
      created_at             TIMESTAMPTZ DEFAULT NOW()
    );

    -- users tablosu zaten var olan kurulumlarda yukarıdaki CREATE bir no-op olur —
    -- yeni sütunları var olan tabloya eklemek için ayrıca gerekli.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS morning_summary_phone TEXT;      -- CRM Faz 4: sabah WhatsApp özeti alıcısı (boşsa kapalı)
    ALTER TABLE users ADD COLUMN IF NOT EXISTS morning_summary_sent_on DATE;    -- aynı gün ikinci gönderimi engeller
    ALTER TABLE users ADD COLUMN IF NOT EXISTS calling_hours_start INT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS calling_hours_end   INT;
    ALTER TABLE users ALTER COLUMN calling_hours_start SET DEFAULT 10;  -- yeni hesaplar 10:00-20:00 ile başlar (2026-12-25); mevcut NULL'lar aynı gün elle 10/20 yapıldı
    ALTER TABLE users ALTER COLUMN calling_hours_end   SET DEFAULT 20;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS elevenlabs_cost_per_1k NUMERIC;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS vapi_public_key TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS balance_try NUMERIC NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS company_name TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS fonzip_user_id INT;  -- Fonzip'teki karşılık gelen üye id'si (kart ile jeton yükleme için)
    -- Aynı numarayı tekrar arama koruması — kaç gün içinde aranmış bir numara "zaten
    -- arandı" sayılıp tekrar aranmasın. Varsayılan 1 = sadece bugün (önceki sabit
    -- davranışla birebir aynı, geriye dönük uyumlu). Müşterileri spam aramadan korumak
    -- için 90'a kadar çıkarılabilir (bkz. src/campaign.ts fillQueue).
    ALTER TABLE users ADD COLUMN IF NOT EXISTS duplicate_call_protection_days INT NOT NULL DEFAULT 1;

    -- AI'ın kendini tanıttığı isim ({{agentName}}) — danışmanın KENDİ adından (users.name)
    -- kasıtlı olarak ayrı: asistanın konuşma kimliği, hesap sahibinin gerçek adı değil.
    -- Varsayılan 'Deniz', danışman Ayarlarım'dan değiştirebilir.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS assistant_name TEXT NOT NULL DEFAULT 'Deniz';

    -- Kullanım Koşulları ve Sorumluluk Beyanı — danışman aradığı/mesaj attığı
    -- numaraların İYS/KVKK uygunluğundan KENDİSİNİN sorumlu olduğunu kabul etmeden
    -- sistemi kullanamaz (bkz. requireUserAuth + /api/terms/accept, server.ts).
    -- terms_version: metin ileride değişirse eski kabul geçersiz sayılır, danışman
    -- yeni versiyonu tekrar onaylamak zorunda kalır — CURRENT_TERMS_VERSION (auth.ts)
    -- ile karşılaştırılır. accepted_ip, "kabul etti" iddiasına karşı basit bir kanıt.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_version INT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_ip TEXT;

    -- SSO (Karat üst uygulaması, Supabase Auth): sso_subject = Supabase kullanıcı id'si (sub
    -- claim), sso_last_login_at = son SSO girişi. E-posta eşleşmesi birincil anahtar olmaya
    -- devam eder; bu sütunlar izleme/denetim içindir (bkz. src/sso.ts, docs/SSO.md).
    ALTER TABLE users ADD COLUMN IF NOT EXISTS sso_subject TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS sso_last_login_at TIMESTAMPTZ;

    -- Global "beni bir daha aramayın" ret listesi — İYS ret-listesi mantığıyla aynı
    -- ilke: bir numara bir danışmana bunu söylediğinde ŞİRKET ÇAPINDA hiçbir danışman
    -- o numarayı bir daha arayamaz (bkz. src/dncList.ts, campaign.ts fillQueue +
    -- server.ts /api/call). Numara TEK doğal anahtar — hangi danışman/hangi arama
    -- eklediyse denetim amaçlı ayrıca tutulur ama engel numaraya bağlı, kullanıcıya değil.
    CREATE TABLE IF NOT EXISTS do_not_call_list (
      phone        TEXT PRIMARY KEY,
      reason       TEXT,             -- transkriptten/görüşme özetinden çıkan kısa gerekçe
      source       TEXT NOT NULL,    -- 'ai_detected' | 'keyword_detected' | 'manual'
      added_by_user_id TEXT REFERENCES users(id),
      vapi_call_id TEXT,             -- ai_detected ise tespitin yapıldığı görüşme
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Vapi HESAPLARI (API anahtarı bazlı) — eşzamanlı arama tavanı hesap başına
    -- uygulanır ve hesabı paylaşan danışmanlar arasında adil bölüşülür (bkz.
    -- src/vapiAccounts.ts, campaign.ts fairShareAllocation). Anahtarın kendisi
    -- tutulmaz; account_key = sha256(anahtar)[0:16], api_key_hint = son 4 karakter.
    CREATE TABLE IF NOT EXISTS vapi_accounts (
      account_key    TEXT PRIMARY KEY,
      label          TEXT,
      api_key_hint   TEXT,
      max_concurrent INT NOT NULL DEFAULT 10,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Jeton (TL) hareketleri — her yükleme/ücretlendirme kalıcı bir satır. balance_try
    -- hızlı okunabilir güncel bakiye, buradaki kayıtlar denetim/geçmiş içindir.
    CREATE TABLE IF NOT EXISTS credit_transactions (
      id             TEXT PRIMARY KEY,
      user_id        TEXT NOT NULL REFERENCES users(id),
      amount         NUMERIC NOT NULL,   -- pozitif: yükleme/düzeltme, negatif: arama ücreti
      type           TEXT NOT NULL,      -- 'topup' | 'call_charge' | 'adjustment' | 'card_topup'
      vapi_call_id   TEXT,               -- call_charge işlemleri için
      fonzip_debt_id TEXT,               -- card_topup işlemleri için (Fonzip borç id'si)
      note           TEXT,
      created_at     TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_credit_tx_user ON credit_transactions(user_id);
    ALTER TABLE credit_transactions ADD COLUMN IF NOT EXISTS fonzip_debt_id TEXT;
    -- Aynı aramayı iki kez ücretlendirmeyi DB seviyesinde imkansız kılar — bir webhook
    -- (örn. deploy sırasında) tekrar gönderilse bile ikinci ücretlendirme sessizce reddedilir.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_tx_call_charge
      ON credit_transactions(vapi_call_id) WHERE type = 'call_charge';
    -- Aynı Fonzip ödemesi (webhook tekrar gönderilse bile) bakiyeye iki kez işlenemez.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_tx_fonzip_debt
      ON credit_transactions(fonzip_debt_id) WHERE type = 'card_topup';

    -- Fonzip OAuth token'ı hesaplar arası paylaşılır ve tekrar-kullanılmalıdır (aynı anda
    -- ikinci bir token isteği 409 döner) — bu yüzden süreç hafızası yerine DB'de tutulur.
    CREATE TABLE IF NOT EXISTS fonzip_config (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      expires_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS calls (
      vapi_call_id TEXT PRIMARY KEY,
      data         JSONB NOT NULL,
      start_time   TIMESTAMPTZ,
      status       TEXT,
      created_at   TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id         TEXT PRIMARY KEY,
      data       JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS scenarios (
      id         TEXT PRIMARY KEY,
      data       JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS campaign_state (
      id         TEXT PRIMARY KEY DEFAULT 'current',
      data       JSONB,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );

    -- Kalıcı kampanya kayıtları — geçmiş kampanyalar karşılaştırılabilir, silinmez.
    -- campaign_state (yukarıdaki) artık kullanılmıyor, geriye dönük uyumluluk için duruyor.
    CREATE TABLE IF NOT EXISTS campaigns (
      id               TEXT PRIMARY KEY,
      name             TEXT NOT NULL,
      scenario_id      TEXT,
      scenario_name    TEXT,
      status           TEXT NOT NULL DEFAULT 'draft', -- draft|running|paused|completed|stopped
      max_concurrent   INT  NOT NULL DEFAULT 1,
      start_from_index INT  NOT NULL DEFAULT 0,
      call_limit       INT  NOT NULL DEFAULT 0,
      answered_limit   INT  NOT NULL DEFAULT 0,
      contacts         JSONB NOT NULL DEFAULT '[]',
      created_at       TIMESTAMPTZ DEFAULT NOW(),
      started_at       TIMESTAMPTZ,
      completed_at     TIMESTAMPTZ,
      updated_at       TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_campaigns_status     ON campaigns (status);
    CREATE INDEX IF NOT EXISTS idx_campaigns_created_at ON campaigns (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_calls_campaign_id    ON calls ((data ->> 'campaignId'));

    -- Otomatik yeniden arama — max_attempts=1 (varsayılan) eski davranışla birebir
    -- aynı (hiç retry yok). delay_minutes sadece max_attempts>1 iken anlam kazanır.
    ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS retry_max_attempts  INT NOT NULL DEFAULT 1;
    ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS retry_delay_minutes INT NOT NULL DEFAULT 30;
    -- Reattempt kuralı varsayılanı (sektör standardı, bkz. JustCall "Reattempt Rules"):
    -- cevapsız/meşgul → 2 saat sonra 1 kez daha. Sadece YENİ satırları etkiler;
    -- mevcut kampanyaların kendi değerleri korunur.
    ALTER TABLE campaigns ALTER COLUMN retry_max_attempts  SET DEFAULT 2;
    ALTER TABLE campaigns ALTER COLUMN retry_delay_minutes SET DEFAULT 120;
    -- 2026-12-11 sektör standardı (bkz. campaigns.ts RETRY_DEFAULTS): toplam 3 deneme,
    -- meşgul için ayrı/kısa bekleme (30 dk), günde en fazla 2 otomatik tekrar.
    -- Mevcut kampanyaların değerleri korunur; yeni sütunlar eski satırlarda varsayılanı alır.
    ALTER TABLE campaigns ALTER COLUMN retry_max_attempts  SET DEFAULT 3;
    ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS retry_busy_delay_minutes INT NOT NULL DEFAULT 30;
    ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS retry_daily_cap          INT NOT NULL DEFAULT 2;
    -- Kampanya neden duraklatıldı: 'user' | 'credit' | 'plan' (bkz. campaigns.ts PauseReason).
    -- Akıllı Plan yalnızca kendi ('plan') duraklatmasını geri açar; danışmanın elle ya da
    -- kredi tükenmesiyle duraklatılan kampanyaya dokunmaz. status != 'paused' iken NULL.
    ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS pause_reason TEXT;

    -- Lead kaynağı (hangi ilan/reklam/liste) — raporlamada dönüşüm oranını kaynağa göre kırmak için.
    -- customer_phone/scenario_id gibi diğer JSONB alanlar da düz sütun değil, fonksiyonel
    -- index ile sorgulanıyor — aynı örüntü.
    CREATE INDEX IF NOT EXISTS idx_calls_lead_source ON calls ((data ->> 'leadSource'));

    -- Not: randevu → satış dönüşümü (outcome/outcomeNote) appointments.data JSONB
    -- içinde tutulur (tablonun geri kalanıyla aynı örüntü) — ayrı sütun gerekmez.

    -- Şirket geneli script kısıtlamaları — admin tanımlar, tüm danışmanların AI prompt
    -- üretimini etkiler (bkz. src/promptgen.ts). Tek satır, id sabit 'global'.
    CREATE TABLE IF NOT EXISTS company_script_rules (
      id                       TEXT PRIMARY KEY DEFAULT 'global',
      banned_phrases           TEXT[] NOT NULL DEFAULT '{}',
      required_disclosure      TEXT,
      forbid_price_commitment  BOOLEAN NOT NULL DEFAULT true,
      updated_at               TIMESTAMPTZ DEFAULT NOW()
    );

    -- Çok kiracılı veri izolasyonu — nullable (eski kayıtlar boot sırasında admin'e atanır, bkz. src/users.ts backfillOwnerlessRows).
    ALTER TABLE calls        ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id);
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id);
    ALTER TABLE scenarios    ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id);
    ALTER TABLE campaigns    ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id);
    CREATE INDEX IF NOT EXISTS idx_calls_user_id        ON calls (user_id);
    CREATE INDEX IF NOT EXISTS idx_appointments_user_id ON appointments (user_id);
    CREATE INDEX IF NOT EXISTS idx_scenarios_user_id    ON scenarios (user_id);
    CREATE INDEX IF NOT EXISTS idx_campaigns_user_id    ON campaigns (user_id);

    -- Roleplay Pratik (bkz. src/personas.ts) — danışmanın tarayıcıdan mikrofonla AI
    -- persona ile yaptığı pratik görüşmeler de GERÇEK aramalarla aynı calls tablosuna
    -- yazılır (aynı webhook/billing zincirini olduğu gibi yeniden kullanmak için) —
    -- ama İstatistikler/Geçmiş Aramalar gibi gerçek performans görünümlerini kirletmesin
    -- diye bu bayrakla ayırt edilir (bkz. src/calls.ts getStats RANGE filtresi).
    ALTER TABLE calls ADD COLUMN IF NOT EXISTS is_practice BOOLEAN NOT NULL DEFAULT false;
    CREATE INDEX IF NOT EXISTS idx_calls_is_practice ON calls (is_practice) WHERE is_practice = true;

    -- Admin panelden girilen API key'leri (şifreli) — .env yerine canlı override
    CREATE TABLE IF NOT EXISTS app_settings (
      key        TEXT PRIMARY KEY,
      value_enc  TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );

    -- Admin panel için basit şifre-korumalı oturum
    CREATE TABLE IF NOT EXISTS admin_sessions (
      id         TEXT PRIMARY KEY,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_calls_start_time      ON calls (start_time DESC NULLS LAST);
    CREATE INDEX IF NOT EXISTS idx_calls_status          ON calls (status);
    CREATE INDEX IF NOT EXISTS idx_calls_customer_phone  ON calls ((data ->> 'customerPhone'));
    CREATE INDEX IF NOT EXISTS idx_calls_scenario_id     ON calls ((data ->> 'scenarioId'));
    CREATE INDEX IF NOT EXISTS idx_calls_follow_up       ON calls (((data ->> 'followUp')::boolean))
      WHERE (data ->> 'followUp')::boolean = true;

    -- ── Adaylar (Leads) — RLM birleşimi Faz 1 ────────────────────────────────
    -- Aynı calls/appointments desenini izler: sık filtrelenen alanlar (stage, user_id,
    -- meta_lead_id dedup için) gerçek sütun, geri kalanı JSONB 'data'.
    CREATE TABLE IF NOT EXISTS leads (
      id           TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL REFERENCES users(id),
      stage        TEXT NOT NULL DEFAULT 'NEW',
      meta_lead_id TEXT UNIQUE,  -- Meta senkronunda aynı lead'i iki kez içe aktarmamak için
      data         JSONB NOT NULL,
      created_at   TIMESTAMPTZ DEFAULT NOW(),
      updated_at   TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_leads_user_id ON leads (user_id);
    CREATE INDEX IF NOT EXISTS idx_leads_stage   ON leads (stage);
    CREATE INDEX IF NOT EXISTS idx_leads_phone   ON leads ((data ->> 'phone'));

    -- CRM Faz 2 göçü (2026-11): 7 aşamalı huni → 6 aşama. Nitelikli/Gezme → Randevu,
    -- Teklif → Yetki/Anlaşma. Eski kod data.legacyStage'de saklanır. İdempotent:
    -- göçecek satır kalmayınca hiçbir şey yapmaz. (bkz. types.ts normalizeLeadStage)
    UPDATE leads
       SET data  = data || jsonb_build_object('legacyStage', stage),
           stage = CASE stage WHEN 'OFFER' THEN 'AGREEMENT' ELSE 'MEETING' END
     WHERE stage IN ('QUALIFIED', 'VIEWING', 'OFFER');

    CREATE TABLE IF NOT EXISTS lead_activities (
      id         TEXT PRIMARY KEY,
      lead_id    TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      user_id    TEXT REFERENCES users(id),
      type       TEXT NOT NULL,
      data       JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_lead_activities_lead_id ON lead_activities (lead_id);

    -- Görevler / sonraki adım (CRM Faz 1, bkz. src/tasks.ts). Randevu = kind 'meeting'.
    -- lead_id boş olabilir (kişiye bağlı olmayan serbest görev). Çoğu satırı sistem
    -- açar (source ai_call/meta/whatsapp); danışman tamamlar ya da erteler.
    CREATE TABLE IF NOT EXISTS tasks (
      id           TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL REFERENCES users(id),
      lead_id      TEXT REFERENCES leads(id) ON DELETE CASCADE,
      title        TEXT NOT NULL,
      kind         TEXT NOT NULL DEFAULT 'call',     -- call | whatsapp | meeting | other
      due_at       TIMESTAMPTZ NOT NULL,
      status       TEXT NOT NULL DEFAULT 'open',     -- open | done
      source       TEXT NOT NULL DEFAULT 'manual',   -- manual | ai_call | whatsapp | meta | system
      vapi_call_id TEXT,
      note         TEXT,
      snooze_count INT NOT NULL DEFAULT 0,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      done_at      TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_user_due ON tasks (user_id, status, due_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_lead ON tasks (lead_id);

    -- Akıllı Plan — belirli gün/saat penceresinde otomatik kampanya açıp kapatan
    -- zamanlayıcı (bkz. src/smartPlans.ts). campaigns tablosuna MOD eklemek yerine
    -- ayrı bir wrapper: her tetiklendiğinde normal bir campaigns satırı yaratıp
    -- campaignLoad/campaignStart'ı olduğu gibi çağırır — dialer motoruna dokunmaz.
    -- Faz 3: segment_rule şimdilik sadece sabit bir lead ID listesi tutar
    -- ({"type":"STATIC_LIST","leadIds":[...]}); kural motoru (NEVER_CONTACTED vb.)
    -- Faz 4'te eklenecek.
    CREATE TABLE IF NOT EXISTS smart_plans (
      id                  TEXT PRIMARY KEY,
      user_id             TEXT NOT NULL REFERENCES users(id),
      name                TEXT NOT NULL,
      status              TEXT NOT NULL DEFAULT 'active', -- active|paused|archived
      scenario_id         TEXT,
      scenario_name       TEXT,
      max_concurrent      INT NOT NULL DEFAULT 1,
      daily_call_cap      INT NOT NULL DEFAULT 0,         -- 0 = sınırsız
      days_of_week        INT[] NOT NULL DEFAULT '{1,2,3,4,5}', -- 0=Paz..6=Cmt
      window_start_hour   INT NOT NULL,
      window_end_hour     INT NOT NULL,
      segment_rule        JSONB NOT NULL,
      last_run_date       DATE,
      active_campaign_id  TEXT REFERENCES campaigns(id),
      created_at          TIMESTAMPTZ DEFAULT NOW(),
      updated_at          TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_smart_plans_user_id ON smart_plans (user_id);
    CREATE INDEX IF NOT EXISTS idx_smart_plans_status   ON smart_plans (status);

    -- Bir kampanya bir Akıllı Plan tarafından otomatik açıldıysa geriye dönük bağlantı —
    -- daha önce SADECE kampanya adındaki serbest metin ("Plan Adı — 2026-09-17") vardı,
    -- danışman kendi plan adını tanımazsa Kampanya Geçmişi'nde "gizemli" bir kampanya
    -- görüyordu. Elle açılan kampanyalarda NULL kalır.
    ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS smart_plan_id TEXT REFERENCES smart_plans(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_campaigns_smart_plan_id ON campaigns (smart_plan_id);

    -- smart_plans.active_campaign_id → campaigns(id) FK'sı ON DELETE SET NULL olmalı:
    -- eski kurulumlarda düz REFERENCES (NO ACTION) ile yaratıldı, bu yüzden planın
    -- işaret ettiği kampanya silinmek istenince FK ihlaliyle 500 dönüyordu. İdempotent:
    -- yalnızca confdeltype 'n' (SET NULL) değilse düşürüp yeniden kurar.
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'smart_plans_active_campaign_id_fkey'
          AND conrelid = 'smart_plans'::regclass
          AND confdeltype <> 'n'
      ) THEN
        ALTER TABLE smart_plans DROP CONSTRAINT smart_plans_active_campaign_id_fkey;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'smart_plans_active_campaign_id_fkey'
          AND conrelid = 'smart_plans'::regclass
      ) THEN
        ALTER TABLE smart_plans
          ADD CONSTRAINT smart_plans_active_campaign_id_fkey
          FOREIGN KEY (active_campaign_id) REFERENCES campaigns(id) ON DELETE SET NULL;
      END IF;
    END $$;

    -- Sık kullanılan sorgu yolları için bileşik/ifade indeksleri (mevcut veri boyutunda
    -- CONCURRENTLY gerekmez; boot sırasında saniyeler sürer):
    --  • calls: danışman + zaman sıralı listeler (Geçmiş Aramalar, istatistikler)
    --  • leads: danışman + son güncelleme (aday listesi, "dokunulmamış" sorguları)
    --  • whatsapp_messages: aday sohbet geçmişi + gelen kutusu
    --  • calls: kampanya bazlı birleşimler (listCampaigns, kampanya analizi)
    --  • leads: numaranın rakam-normalize eşleşmesi (WhatsApp gelen mesaj → aday).
    --    İFADE whatsappCampaigns.ts recordChannelMessage'daki WHERE ile BİREBİR aynı
    --    olmalı — aksi halde planlayıcı indeksi kullanmaz.
    CREATE INDEX IF NOT EXISTS idx_calls_user_start            ON calls (user_id, start_time DESC);
    CREATE INDEX IF NOT EXISTS idx_leads_user_updated          ON leads (user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_msgs_user_lead_created   ON whatsapp_messages (user_id, lead_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_calls_user_campaign         ON calls (user_id, (data->>'campaignId'));
    CREATE INDEX IF NOT EXISTS idx_leads_phone_norm            ON leads (user_id, regexp_replace(data->>'phone', '\\D', '', 'g'));

    -- Meta Lead Ads bağlantısı — danışman Meta Business'tan aldığı Page Access Token'ı
    -- elle yapıştırır (Vapi/ElevenLabs key deseniyle aynı — tam OAuth akışı ayrı bir
    -- Meta App kaydı/redirect URI onayı gerektirir, kapsam dışı bırakıldı). Sayfa
    -- üzerindeki TÜM lead formları otomatik senkronize edilir (bkz. src/metaLeads.ts).
    ALTER TABLE users ADD COLUMN IF NOT EXISTS meta_page_id TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS meta_page_name TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS meta_page_access_token_enc TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS meta_last_sync_at TIMESTAMPTZ;

    -- WhatsApp (Twilio) bağlantısı — RLM birleşimi Faz 3.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_account_sid TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_auth_token_enc TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;

    CREATE TABLE IF NOT EXISTS whatsapp_templates (
      id                 TEXT PRIMARY KEY,
      user_id            TEXT NOT NULL REFERENCES users(id),
      name               TEXT NOT NULL,
      category           TEXT NOT NULL DEFAULT 'MARKETING',
      body               TEXT NOT NULL,
      variables          JSONB NOT NULL DEFAULT '[]',
      twilio_content_sid TEXT,
      rejection_reason   TEXT,
      status             TEXT NOT NULL DEFAULT 'DRAFT',
      created_at         TIMESTAMPTZ DEFAULT NOW(),
      updated_at         TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_whatsapp_templates_user_id ON whatsapp_templates (user_id);

    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id           TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL REFERENCES users(id),
      lead_id      TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      twilio_sid   TEXT UNIQUE,
      direction    TEXT NOT NULL, -- 'IN' | 'OUT'
      status       TEXT NOT NULL DEFAULT 'QUEUED',
      body         TEXT NOT NULL,
      template_id  TEXT,
      campaign_id  TEXT,
      error_message TEXT,
      created_at   TIMESTAMPTZ DEFAULT NOW(),
      updated_at   TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_lead_id ON whatsapp_messages (lead_id);
    CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_user_id ON whatsapp_messages (user_id);

    CREATE TABLE IF NOT EXISTS whatsapp_campaigns (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES users(id),
      name          TEXT NOT NULL,
      template_id   TEXT NOT NULL REFERENCES whatsapp_templates(id),
      status        TEXT NOT NULL DEFAULT 'DRAFT',
      filter        JSONB NOT NULL DEFAULT '{}',
      variable_map  JSONB NOT NULL DEFAULT '{}',
      created_at    TIMESTAMPTZ DEFAULT NOW(),
      completed_at  TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_whatsapp_campaigns_user_id ON whatsapp_campaigns (user_id);

    CREATE TABLE IF NOT EXISTS whatsapp_campaign_recipients (
      id           TEXT PRIMARY KEY,
      campaign_id  TEXT NOT NULL REFERENCES whatsapp_campaigns(id) ON DELETE CASCADE,
      lead_id      TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      status       TEXT NOT NULL DEFAULT 'PENDING',
      error_msg    TEXT,
      sent_at      TIMESTAMPTZ,
      UNIQUE (campaign_id, lead_id)
    );

    -- Mesaj hangi kanaldan gitti/geldi — 'TWILIO' (Business API, toplu kampanyalar
    -- SADECE buradan gider) veya 'PERSONAL' (şahsi hesap, Baileys/WhatsApp Web
    -- protokolü — KASITLI olarak sadece bire-bir kullanım için, bkz. whatsappPersonal.ts).
    ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'TWILIO';

    -- Twilio statusCallback ile güncellenen teslimat durumu (SENT→QUEUED→SENT→
    -- DELIVERED→READ, veya UNDELIVERED/FAILED) — Twilio'nun kendi MessageStatus
    -- değerleri büyük harfe çevrilerek doğrudan yazılır, bkz. whatsapp.ts.
    ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS media_url TEXT;

    -- Kampanya geçmişinde sent/failed sayıları kalıcı olsun diye (whatsapp_campaign_recipients
    -- tek tek satır tutuyor ama geçmiş listesi bunları hiç aggregate etmiyordu).
    ALTER TABLE whatsapp_campaigns ADD COLUMN IF NOT EXISTS sent_count INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE whatsapp_campaigns ADD COLUMN IF NOT EXISTS failed_count INTEGER NOT NULL DEFAULT 0;

    -- Şahsi WhatsApp (Baileys) oturumu — dosya sistemi yerine DB'de tutulur, çünkü
    -- Railway container'ları her deploy'da sıfırlanır (useMultiFileAuthState'in
    -- varsayılan dosya tabanlı deposu kalıcı olmazdı, her deploy'da yeniden QR
    -- okutmak gerekirdi). creds/keys Baileys'in kendi BufferJSON formatıyla saklanır.
    CREATE TABLE IF NOT EXISTS whatsapp_personal_sessions (
      user_id      TEXT PRIMARY KEY REFERENCES users(id),
      creds        JSONB,
      keys         JSONB NOT NULL DEFAULT '{}', -- ARTIK KULLANILMIYOR (bkz. whatsapp_personal_keys) — geriye
                                                 -- dönük uyumluluk için sütun silinmedi, yeni yazım/okuma yapılmıyor.
      status       TEXT NOT NULL DEFAULT 'disconnected', -- disconnected|qr_pending|connected
      phone_number TEXT,
      updated_at   TIMESTAMPTZ DEFAULT NOW()
    );

    -- Signal protokolü anahtarları — ÖNCEDEN whatsapp_personal_sessions.keys'te TEK BİR
    -- dev JSONB blob'du: her mesajda (Baileys'in keys.set çağrısında) TÜM blob yeniden
    -- serialize edilip Postgres'e komple yazılıyordu. Sadece birkaç günlük hafif testte
    -- bile bu blob ~465KB'a ulaşmıştı — gerçek kullanımda MB'lara çıkar, her mesajda o
    -- kadar veriyi yeniden yazmak DB'ye/gecikmeye gereksiz yük bindirir, özellikle
    -- onlarca danışman aynı anda bağlıyken aynı sınırlı bağlantı havuzunu paylaşarak.
    -- Satır bazlı saklama, her yazımı SADECE değişen anahtarlarla sınırlar.
    CREATE TABLE IF NOT EXISTS whatsapp_personal_keys (
      user_id      TEXT NOT NULL REFERENCES users(id),
      category     TEXT NOT NULL,
      key_id       TEXT NOT NULL,
      value        JSONB NOT NULL,
      updated_at   TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, category, key_id)
    );
  `;

  for (let attempt = 1; attempt <= INIT_RETRIES; attempt++) {
    try {
      await pool.query(ddl);
      await initKrbSchema(pool); // KRB değerleme modülü tabloları (src/krb/schema.ts)
      await initPracticeSchema(pool); // Pratik Yap değerlendirmeleri (src/practice/schema.ts)
      return;
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      const isWaking =
        msg.includes('endpoint has been disabled') ||
        msg.includes('connection refused') ||
        msg.includes('ECONNREFUSED') ||
        msg.includes('terminating connection');

      if (isWaking && attempt < INIT_RETRIES) {
        console.warn(`[DB] Bağlantı denemesi ${attempt}/${INIT_RETRIES} başarısız — ${INIT_RETRY_MS / 1000}sn sonra yeniden denenecek:`, msg);
        await new Promise(r => setTimeout(r, INIT_RETRY_MS));
      } else {
        throw err;
      }
    }
  }
}

export default pool;
