// KRB — ofis kapanış verisi: Databank satırlarını ayrıştırır, krb_closings'e yazar, istatistik verir.
// Databank biçimi (2022-Haziran sonrası sayfalar): Tarih | Satıldı/Kiralandı | Cinsi | İl/İlçe |
// Semt/Mahalle | Adres | Açıklama | Fiyatı. m², oda, kat, yaş yapılandırılmış değil, Açıklama
// serbest metninden çıkarılır ("3+1 92 m2 Net 103 m2 Brüt Asansörlü Otoparklı Bina Yaşı 13").
// 2025+2026 ölçümü: 1.403 satılmış konutun %90'ında oda, %88'inde m² bulunuyor; yaş ve kat %15.
import pool from '../db';
import { DEFAULT_OFFICE_ID } from './schema';
import crypto from 'crypto';

export interface ClosingRow {
  tarih: string | null;     // ISO tarih ya da 'YYYY-MM'
  islem: string;            // Satıldı / Satış / Kiralandı / Kiralama
  cins: string;             // Konut / Arsa / Ticari …
  ilce: string;
  mahalle: string;
  adres: string;
  aciklama: string;
  fiyat: string | number | null;
  rowRef?: string;          // "sayfa:satırNo" — aynı içerikli iki gerçek satış (aynı projede aynı ay aynı fiyat) ayrı kalsın diye
}

export interface ParsedDescription {
  oda?: string; net_m2?: number; brut_m2?: number; m2_belirsiz?: number; bina_yasi?: number;
  kat?: string; asansor?: boolean; otopark?: boolean; site?: boolean; property_type: 'daire' | 'villa';
}

const TR_LOWER = (s: string) => s.toLocaleLowerCase('tr');

export function parsePrice(v: string | number | null | undefined): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/₺|tl/gi, '').trim();
  // "20.000.000,00" → 20000000 ; "20000000" → 20000000 ; "20,000,000" → 20000000
  if (/,\d{2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/[.,]/g, '');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseMonth(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = String(v).match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-01` : null;
}

export function parseDescription(d: string | null | undefined, refYear = new Date().getFullYear()): ParsedDescription {
  const t = TR_LOWER(d || '').replace(/m²/g, 'm2').replace(/mt2/g, 'm2').replace(/\bm3\b/g, 'm2');
  const r: ParsedDescription = { property_type: /villa|müstakil/.test(t) ? 'villa' : 'daire' };
  let m = t.match(/(\d+(?:[.,]5)?)\s*\+\s*(\d)/);
  if (m) r.oda = `${m[1].replace(',', '.')}+${m[2]}`;
  for (const kind of ['net', 'brüt', 'brut'] as const) {
    const a = t.match(new RegExp(`(\\d{2,4})\\s*m2\\s*${kind}`)) || t.match(new RegExp(`${kind}\\s*(\\d{2,4})\\s*m2`));
    if (a) { if (kind === 'net') r.net_m2 = Number(a[1]); else r.brut_m2 = Number(a[1]); }
  }
  if (r.net_m2 == null && r.brut_m2 == null) { m = t.match(/(\d{2,4})\s*m2/); if (m) r.m2_belirsiz = Number(m[1]); }
  m = t.match(/bina\s*ya[şs][ıi]\s*:?\s*(\d{1,3})/) || t.match(/(\d{1,3})\s*ya[şs][ıi]nda/) || t.match(/(\d{1,3})\s*y[ıi]ll[ıi]k/);
  if (m) r.bina_yasi = Number(m[1]);
  else { m = t.match(/(19\d\d|20\d\d)\s*yap[ıi]m/); if (m) r.bina_yasi = refYear - Number(m[1]); }
  if (r.bina_yasi == null && /s[ıi]f[ıi]r|yeni proje/.test(t)) r.bina_yasi = 0;
  m = t.match(/(\d{1,2})\s*\.?\s*kat\b/) || t.match(/\bkat\s*:?\s*(\d{1,2})\b/);
  if (m) r.kat = m[1];
  else if (/bahçe kat|bahce kat/.test(t)) r.kat = 'bahçe';
  else if (/yüksek giriş/.test(t)) r.kat = 'yüksek giriş';
  else if (/giriş kat|giris kat|zemin/.test(t)) r.kat = 'giriş';
  else if (/çatı|cati|dubleks/.test(t)) r.kat = 'çatı/dubleks';
  if (/asans[öo]r(l[üu]|\s*var)|asams/.test(t)) r.asansor = true;
  else if (/asans[öo]r(s[üu]z|.{0,12}yok)/.test(t)) r.asansor = false;
  if (/otopark(l[ıi]|\s*var)/.test(t)) r.otopark = true;
  else if (/otopark.{0,6}yok/.test(t)) r.otopark = false;
  if (/\bsite/.test(t)) r.site = true;
  return r;
}

// Yeniden içe aktarımda aynı satır atlanır. Anahtar satır konumunu (rowRef) içerir: Databank'ta
// birebir aynı içerikli satırlar gerçek ayrı satışlar (ilk ölçümde 1.403 satırın 46'sı), içerik
// bazlı anahtar bunları yutuyordu.
function importKey(row: ClosingRow, month: string, price: number): string {
  return crypto.createHash('sha1').update([row.rowRef ?? '', month, row.ilce, row.mahalle, row.adres, row.aciklama, price].join('|')).digest('hex').slice(0, 24);
}

export interface ImportSummary { total: number; inserted: number; skippedDuplicate: number; skippedNotSale: number; skippedNoPrice: number; }

// Yalnızca satılmış konutlar (kiralama Faz 2). Aynı satır ikinci kez gelirse import_key ile atlanır.
export async function importClosings(rows: ClosingRow[], userId: string, officeId = DEFAULT_OFFICE_ID): Promise<ImportSummary> {
  const s: ImportSummary = { total: rows.length, inserted: 0, skippedDuplicate: 0, skippedNotSale: 0, skippedNoPrice: 0 };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const row of rows) {
      const islem = TR_LOWER(row.islem || '').trim();
      const cins = TR_LOWER(row.cins || '').trim();
      if (!islem.startsWith('sat') || cins !== 'konut') { s.skippedNotSale++; continue; }
      const price = parsePrice(row.fiyat);
      const month = parseMonth(row.tarih);
      if (!price || !month) { s.skippedNoPrice++; continue; }
      const p = parseDescription(row.aciklama, Number(month.slice(0, 4)));
      const m2 = p.net_m2 ?? (p.brut_m2 ? Math.round(p.brut_m2 * 0.85) : undefined) ?? p.m2_belirsiz ?? null;
      const m2Source = p.net_m2 != null ? 'net' : p.brut_m2 != null ? 'brut' : p.m2_belirsiz != null ? 'belirsiz' : null;
      const tlM2 = m2 && m2 >= 20 && m2 <= 1000 ? Math.round(price / m2) : null;
      const key = importKey(row, month, price);
      const res = await client.query(
        `INSERT INTO krb_closings (id, office_id, user_id, sale_month, kind, property_type, ilce, mahalle, adres, aciklama,
           net_m2, brut_m2, m2_used, m2_source, oda, kat, bina_yasi, asansor, otopark, site, sale_price, tl_m2, imported_from, import_key)
         VALUES ($1,$2,$3,$4,'sale',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'databank',$22)
         ON CONFLICT (office_id, import_key) WHERE import_key IS NOT NULL DO NOTHING`,
        ['cls_' + key, officeId, userId, month, p.property_type, row.ilce?.trim() || null, row.mahalle?.trim() || null,
         row.adres?.trim() || null, row.aciklama?.trim() || null, p.net_m2 ?? null, p.brut_m2 ?? null, m2, m2Source,
         p.oda ?? null, p.kat ?? null, p.bina_yasi ?? null, p.asansor ?? null, p.otopark ?? null, p.site ?? null, price, tlM2, key],
      );
      if (res.rowCount) s.inserted++; else s.skippedDuplicate++;
    }
    await client.query('COMMIT');
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
  return s;
}

export interface ClosingStats {
  total: number; withM2: number; withTlM2: number; withAge: number; withFloor: number;
  byIlce: Array<{ ilce: string; n: number; medianTlM2: number | null; q1: number | null; q3: number | null }>;
  byMonth: Array<{ month: string; n: number; medianTlM2: number | null }>;
}

export async function closingStats(officeId = DEFAULT_OFFICE_ID, opts: { since?: string; ilce?: string } = {}): Promise<ClosingStats> {
  const where = [`office_id = $1`, `kind = 'sale'`, `property_type = 'daire'`];
  const vals: unknown[] = [officeId];
  if (opts.since) { vals.push(opts.since); where.push(`sale_month >= $${vals.length}`); }
  if (opts.ilce) { vals.push(opts.ilce); where.push(`ilce = $${vals.length}`); }
  const w = where.join(' AND ');
  const tot = await pool.query(
    `SELECT COUNT(*)::int total, COUNT(m2_used)::int with_m2, COUNT(tl_m2)::int with_tl, COUNT(bina_yasi)::int with_age, COUNT(kat)::int with_floor
       FROM krb_closings WHERE ${w}`, vals);
  const ilce = await pool.query(
    `SELECT ilce, COUNT(tl_m2)::int n,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY tl_m2) med,
            percentile_cont(0.25) WITHIN GROUP (ORDER BY tl_m2) q1,
            percentile_cont(0.75) WITHIN GROUP (ORDER BY tl_m2) q3
       FROM krb_closings WHERE ${w} AND tl_m2 IS NOT NULL GROUP BY ilce ORDER BY n DESC LIMIT 20`, vals);
  const month = await pool.query(
    `SELECT to_char(sale_month, 'YYYY-MM') AS period, COUNT(tl_m2)::int n, percentile_cont(0.5) WITHIN GROUP (ORDER BY tl_m2) med
       FROM krb_closings WHERE ${w} AND tl_m2 IS NOT NULL GROUP BY 1 ORDER BY 1`, vals);
  const r = tot.rows[0];
  return {
    total: r.total, withM2: r.with_m2, withTlM2: r.with_tl, withAge: r.with_age, withFloor: r.with_floor,
    byIlce: ilce.rows.map(x => ({ ilce: x.ilce, n: x.n, medianTlM2: x.med != null ? Math.round(Number(x.med)) : null, q1: x.q1 != null ? Math.round(Number(x.q1)) : null, q3: x.q3 != null ? Math.round(Number(x.q3)) : null })),
    byMonth: month.rows.map(x => ({ month: x.period, n: x.n, medianTlM2: x.med != null ? Math.round(Number(x.med)) : null })),
  };
}
