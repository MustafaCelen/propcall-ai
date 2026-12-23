// KRB (Karşılaştırmalı Rayiç Bedel) modülü — şema. db.ts initDb sonunda çağrılır.
// Tasarım: docs/KRB_FAZ1_TEKNIK_TASARIM.md §2. Tüm tablolar krb_ önekli; ana şemaya dokunmaz.
//
// office_id: Faz 1'de tek ofis (Platin Karma) — users tablosunda ofis kavramı yok, bu yüzden
// sabit DEFAULT_OFFICE_ID kullanılır; çok ofisli yapıya geçişte users.office_id eklenip buradaki
// sütunlar olduğu gibi kalır.
import type { Pool } from 'pg';

export const DEFAULT_OFFICE_ID = 'platin-karma';

export async function initKrbSchema(pool: Pool): Promise<void> {
  await pool.query(`
    -- Ofisin gerçekleşen satışları (Databank içe aktarımı + danışman girişi). Mülk sahibi bilgisi
    -- YOK; adres mahalle + site/apartman düzeyinde (Databank'ta da öyle). Doğruluk ölçümü ve
    -- pazarlık payı öğrenimi için kullanılır; emsal olarak da (kind='sold') motora girer.
    CREATE TABLE IF NOT EXISTS krb_closings (
      id             TEXT PRIMARY KEY,
      office_id      TEXT NOT NULL,
      user_id        TEXT REFERENCES users(id),        -- giren danışman (içe aktarımda admin)
      sale_month     DATE NOT NULL,                    -- ayın 1'i; Databank'ta gün anlamsız
      kind           TEXT NOT NULL DEFAULT 'sale',     -- 'sale' | 'rent' (kiralama Faz 2)
      property_type  TEXT NOT NULL DEFAULT 'daire',    -- 'daire' | 'villa' | 'diger'
      ilce           TEXT,
      mahalle        TEXT,
      adres          TEXT,
      aciklama       TEXT,
      net_m2         INT,
      brut_m2        INT,
      m2_used        INT,                              -- net ?? brüt*0.85 ?? belirsiz
      m2_source      TEXT,                             -- 'net' | 'brut' | 'belirsiz'
      oda            TEXT,
      kat            TEXT,
      bina_yasi      INT,
      asansor        BOOLEAN,
      otopark        BOOLEAN,
      site           BOOLEAN,
      list_price     NUMERIC,                          -- ilan fiyatı (Databank'ta yok; yeni girişlerde zorunlu)
      sale_price     NUMERIC NOT NULL,
      tl_m2          NUMERIC,                          -- sale_price / m2_used
      lat            DOUBLE PRECISION,
      lng            DOUBLE PRECISION,
      imported_from  TEXT NOT NULL DEFAULT 'manual',   -- 'databank' | 'manual'
      import_key     TEXT,                             -- Databank satırının tekil anahtarı (yeniden içe aktarımda çift kayıt önler)
      created_at     TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS krb_closings_import_key ON krb_closings(office_id, import_key) WHERE import_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS krb_closings_office_ilce ON krb_closings(office_id, ilce, sale_month);

    -- Konu mülk (değerlenecek daire) + danışmanın haritada çizdiği emsal arama alanı.
    CREATE TABLE IF NOT EXISTS krb_subjects (
      id             TEXT PRIMARY KEY,
      user_id        TEXT NOT NULL REFERENCES users(id),
      office_id      TEXT NOT NULL,
      title          TEXT,
      ilce           TEXT,
      mahalle        TEXT,
      adres          TEXT,
      lat            DOUBLE PRECISION,
      lng            DOUBLE PRECISION,
      search_area    JSONB,                            -- GeoJSON Polygon; NULL = pin etrafında 600 m
      net_m2         INT,
      brut_m2        INT,
      oda            TEXT,
      kat            TEXT,
      toplam_kat     INT,
      bina_yasi      INT,
      cephe          TEXT,
      asansor        BOOLEAN,
      otopark        BOOLEAN,
      site           BOOLEAN,
      manzara        TEXT,
      durum          TEXT,                             -- 'sifir' | 'yenilenmis' | 'iyi' | 'eski'
      isitma         TEXT,
      notlar         TEXT,
      fizbot_listing_id TEXT,
      created_at     TIMESTAMPTZ DEFAULT NOW(),
      updated_at     TIMESTAMPTZ DEFAULT NOW()
    );
    -- "Değerleme kabulleri v1.0" (docs/DEGERLEME_KABULLERI_V1.md) girdileri — yeni motor (kabuller.ts).
    -- islem/tip: §1 zorunlu alanlar. alanlar: AlanKalemi[] = [{ad, m2, katsayi?}] (§2 alan katsayıları).
    -- duzeltme: danışmanın girdiği oran (ör. -0.05); NULL = 0 okunur. pazarlik: oran; NULL = §2 varsayılanı.
    -- Yapı durumu için ayrı sütun yok: mevcut 'durum' ('sifir'|'yenilenmis'|'iyi'|'eski') motorun
    -- yapı derecesine eşlenir (routes.ts YAPI_DURUMU_ESLEME).
    ALTER TABLE krb_subjects ADD COLUMN IF NOT EXISTS islem TEXT NOT NULL DEFAULT 'satilik';
    ALTER TABLE krb_subjects ADD COLUMN IF NOT EXISTS tip TEXT NOT NULL DEFAULT 'konut';
    ALTER TABLE krb_subjects ADD COLUMN IF NOT EXISTS alanlar JSONB;
    ALTER TABLE krb_subjects ADD COLUMN IF NOT EXISTS duzeltme NUMERIC;
    ALTER TABLE krb_subjects ADD COLUMN IF NOT EXISTS pazarlik NUMERIC;

    -- Emsal havuzu (ofis çapında paylaşımlı). Fizbot'tan çekilen, elle girilen ve kapanışlardan
    -- türetilen kayıtlar aynı şemada. raw: kaynak yanıtının KİŞİSEL VERİ AYIKLANMIŞ hali.
    CREATE TABLE IF NOT EXISTS krb_comparables (
      id             TEXT PRIMARY KEY,
      office_id      TEXT NOT NULL,
      source         TEXT NOT NULL,                    -- 'fizbot' | 'manual' | 'closing'
      source_ref     TEXT,                             -- fizbot listing id / krb_closings.id
      kind           TEXT NOT NULL,                    -- 'active' | 'passive' | 'sold'
      tenure         TEXT NOT NULL DEFAULT 'sale',
      property_type  TEXT NOT NULL DEFAULT 'daire',
      lat            DOUBLE PRECISION,
      lng            DOUBLE PRECISION,
      ilce           TEXT,
      mahalle        TEXT,
      net_m2         INT,
      brut_m2        INT,
      oda            TEXT,
      kat            TEXT,
      toplam_kat     INT,
      bina_yasi      INT,
      asansor        BOOLEAN,
      otopark        BOOLEAN,
      site           BOOLEAN,
      price          NUMERIC NOT NULL,                 -- aktif: güncel; pasif: son; satıldı: satış
      first_price    NUMERIC,
      price_date     DATE NOT NULL,                    -- ilan / kaldırılma / satış tarihi (tarih düzeltmesi bu tarihe göre)
      published_at   DATE,
      unpublished_at DATE,
      days_on_market INT,
      source_url     TEXT,
      fetched_at     TIMESTAMPTZ DEFAULT NOW(),
      raw            JSONB
    );
    -- portal: ilanın geldiği site (Fizbot kaynak sözlüğü: 40001 Sahibinden TR, 40002 HepsiEmlak TR …).
    -- Mustafa'nın kararı 2026-11-24: ana kaynak Sahibinden; diğer portallar aynı ilanın kopyası.
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS portal TEXT;
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS portal_id TEXT;
    -- detail_level: 'quick' (yalnızca hızlı görünüm: fiyat, m², oda, kat) | 'full' (detay + fiyat geçmişi).
    -- fz_*: Fizbot'un kendi rekabet verileri (Mustafa 2026-11-25: elemede kullanılacak) — fiyat oranı
    -- (LOW/FAIR/HIGH, benzerlerine göre %), benzerler arası sıra, taze/yorgun benzer sayısı, ilk fiyata göre değişim.
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS detail_level TEXT NOT NULL DEFAULT 'full';
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS fz_pricing_ratio TEXT;
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS fz_pricing_ratio_pct NUMERIC;
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS fz_similars_position INT;
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS fz_similars_fresh INT;
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS fz_similars_tired INT;
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS fz_price_change_pct NUMERIC;
    -- devren: "Değerleme kabulleri" kural 11 — devren işaretli emsal elenir. tenure ('sale'|'rent')
    -- zaten var; motor emsal durumunu tenure + kind'den türetir (rent→kiralık ilan, sold→gerçekleşen satış).
    ALTER TABLE krb_comparables ADD COLUMN IF NOT EXISTS devren BOOLEAN;
    CREATE UNIQUE INDEX IF NOT EXISTS krb_comparables_source_ref ON krb_comparables(office_id, source, source_ref) WHERE source_ref IS NOT NULL;
    CREATE INDEX IF NOT EXISTS krb_comparables_geo ON krb_comparables(office_id, lat, lng);

    -- Kaydedilmiş raporlar: girdiler (seçilen emsaller, düzeltmeler, şerefiye, endeks değerleri)
    -- ve sonuç dondurulur; aynı konu mülk için sürüm artar.
    CREATE TABLE IF NOT EXISTS krb_reports (
      id             TEXT PRIMARY KEY,
      subject_id     TEXT NOT NULL REFERENCES krb_subjects(id),
      user_id        TEXT NOT NULL REFERENCES users(id),
      version        INT NOT NULL DEFAULT 1,
      inputs         JSONB NOT NULL,
      result         JSONB NOT NULL,
      pdf_path       TEXT,
      share_token    TEXT UNIQUE,
      share_expires_at TIMESTAMPTZ,
      viewed_count   INT NOT NULL DEFAULT 0,
      linked_closing_id TEXT REFERENCES krb_closings(id),  -- gerçekleşince doğruluk eşlemesi
      created_at     TIMESTAMPTZ DEFAULT NOW()
    );

    -- EVDS önbelleği (TP.KFE.TR, TP.KFE.TR10, TP.FG.J0 …). period = 'YYYY-MM'.
    CREATE TABLE IF NOT EXISTS krb_index_series (
      series_code    TEXT NOT NULL,
      period         TEXT NOT NULL,
      value          NUMERIC NOT NULL,
      fetched_at     TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (series_code, period)
    );

    -- Danışman başına Fizbot oturumu (OTP ile alınan Bearer + refresh token, AES-GCM şifreli).
    CREATE TABLE IF NOT EXISTS krb_source_tokens (
      user_id        TEXT NOT NULL REFERENCES users(id),
      source         TEXT NOT NULL,                    -- 'fizbot'
      access_token_enc  TEXT NOT NULL,
      refresh_token_enc TEXT,
      expires_at     TIMESTAMPTZ,
      remote_user_id TEXT,
      remote_label   TEXT,                             -- Fizbot'taki ad + ofis (gösterim için)
      daily_fetches  INT NOT NULL DEFAULT 0,
      daily_fetches_on DATE,
      connected_at   TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, source)
    );

    -- Ofis havuzunda isimli emsal alanları ("Etiler üst", "Bebek sahil") — haritada çizilen çokgen.
    CREATE TABLE IF NOT EXISTS krb_search_areas (
      id             TEXT PRIMARY KEY,
      office_id      TEXT NOT NULL,
      user_id        TEXT NOT NULL REFERENCES users(id),
      name           TEXT NOT NULL,
      area           JSONB NOT NULL,                   -- GeoJSON Polygon
      created_at     TIMESTAMPTZ DEFAULT NOW()
    );
  `);
}
