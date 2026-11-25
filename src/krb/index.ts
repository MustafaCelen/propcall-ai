// KRB — TCMB EVDS seri servisi. Doğrulanmış uç nokta (2026-11-24/25):
//   GET https://evds3.tcmb.gov.tr/igmevdsms-dis/series=<KOD>&startDate=DD-MM-YYYY&endDate=DD-MM-YYYY&type=json
//       [&frequency=5&aggregationTypes=avg]   → günlük/haftalık seriyi aylık ortalamaya çevirir
//   Header: key: <EVDS_API_KEY>   → {"items":[{"Tarih":"2026-1","TP_KFE_TR10":"196.70000000"}, …]}
//   Seri kodları `serieList/type=json&code=<veri grubu>` ile bulundu (bie_kfe, bie_dkdovytl, bie_altinbistbul, bie_tukfiy2003, bie_birimfiyat).
// Tüm seriler krb_index_series'te (series_code, period) olarak önbelleklenir; günde bir yenilenir, anahtar yoksa önbellekle çalışır.
import pool from '../db';
import type { IndexSeries } from './engine';

export const SERIES_ISTANBUL = 'TP.KFE.TR10';      // Konut Fiyat Endeksi İstanbul (2023=100), aylık
export const SERIES_TURKEY = 'TP.KFE.TR';          // Konut Fiyat Endeksi Türkiye, aylık
export const SERIES_CPI = 'TP.GENENDEKS.T1';       // TÜFE genel endeks (2003=100), aylık
export const SERIES_USD = 'TP.DK.USD.A.YTL';       // ABD doları döviz alış, günlük → aylık ortalama
export const SERIES_GOLD_KG = 'TP.ALTINPIYASA.KAP02'; // BİST altın kapanış TL/kg, günlük → aylık ortalama
export const SERIES_MORTGAGE = 'TP.KTF10';         // Konut kredisi ağırlıklı ortalama faiz (%), haftalık → aylık ortalama
export const SERIES_UNIT_IST = 'TP.BIRIMFIYAT.IST'; // İstanbul konut birim fiyatı ₺/m² (değerleme raporları), çeyreklik

const AGGREGATE_MONTHLY = new Set([SERIES_USD, SERIES_GOLD_KG, SERIES_MORTGAGE]);
const REFRESH_MS = 24 * 3600 * 1000;
const lastRefresh = new Map<string, number>();

function fmtDate(d: Date): string { return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`; }

// "2026-1" → "2026-01"; "2026-Q3" olduğu gibi kalır.
function normPeriod(t: string): string {
  const [y, rest] = t.split('-');
  return /^Q/i.test(rest) ? `${y}-${rest.toUpperCase()}` : `${y}-${rest.padStart(2, '0')}`;
}

export async function refreshSeries(code: string): Promise<number> {
  const key = process.env.EVDS_API_KEY;
  if (!key) return 0;
  const start = new Date(); start.setFullYear(start.getFullYear() - 6);
  const agg = AGGREGATE_MONTHLY.has(code) ? '&frequency=5&aggregationTypes=avg' : '';
  const url = `https://evds3.tcmb.gov.tr/igmevdsms-dis/series=${code}&startDate=${fmtDate(start)}&endDate=${fmtDate(new Date())}&type=json${agg}`;
  const res = await fetch(url, { headers: { key } });
  if (!res.ok) throw new Error(`EVDS ${code} HTTP ${res.status}`);
  const json = await res.json() as { items?: Array<Record<string, string>> };
  const col = code.replace(/\./g, '_');
  let n = 0;
  for (const it of json.items || []) {
    const raw = it[col]; const t = it.Tarih;
    if (raw == null || !t) continue;
    const v = Number(raw); if (!Number.isFinite(v)) continue;
    await pool.query(`INSERT INTO krb_index_series (series_code, period, value, fetched_at) VALUES ($1,$2,$3,NOW())
                      ON CONFLICT (series_code, period) DO UPDATE SET value=EXCLUDED.value, fetched_at=NOW()`, [code, normPeriod(t), v]);
    n++;
  }
  lastRefresh.set(code, Date.now());
  return n;
}

export async function getIndexSeries(code = SERIES_ISTANBUL): Promise<IndexSeries | null> {
  const stale = (lastRefresh.get(code) ?? 0) < Date.now() - REFRESH_MS;
  if (stale) { try { await refreshSeries(code); } catch (err) { console.warn('[KRB/EVDS] yenileme başarısız:', code, (err as Error).message); lastRefresh.set(code, Date.now() - REFRESH_MS + 3600_000); } }
  const { rows } = await pool.query(`SELECT period, value FROM krb_index_series WHERE series_code=$1 ORDER BY period`, [code]);
  if (!rows.length) return null;
  const s: IndexSeries = {};
  for (const r of rows) s[r.period] = Number(r.value);
  return s;
}

// ─── Piyasa görünümü (rapor grafikleri) ──────────────────────────────────────
// Rapor oluşturulduğunda dondurulur (inputs.market); eski raporlar için render anında yeniden hesaplanır.
export interface MarketPoint { period: string; kfeIst: number | null; kfeTr: number | null; cpi: number | null; usd: number | null; goldGr: number | null; mortgage: number | null }
export interface MarketSnapshot {
  asOf: string;                 // "YYYY-MM" (son KFE ayı)
  points: MarketPoint[];        // son 25 ay (12 aylık değişim için 24 + 1)
  unitPriceIst: { period: string; value: number } | null;
  change12m: { nominal: number | null; real: number | null; usd: number | null; gold: number | null; turkey: number | null };
  mortgageNow: number | null; usdNow: number | null; goldNow: number | null;
}

function monthsBack(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function buildMarketSnapshot(months = 24): Promise<MarketSnapshot | null> {
  const [ist, tr, cpi, usd, gold, mort, unit] = await Promise.all([
    getIndexSeries(SERIES_ISTANBUL), getIndexSeries(SERIES_TURKEY), getIndexSeries(SERIES_CPI),
    getIndexSeries(SERIES_USD), getIndexSeries(SERIES_GOLD_KG), getIndexSeries(SERIES_MORTGAGE), getIndexSeries(SERIES_UNIT_IST),
  ]);
  if (!ist) return null;
  const istPeriods = Object.keys(ist).filter(p => /^\d{4}-\d{2}$/.test(p)).sort();
  const asOf = istPeriods[istPeriods.length - 1];
  const pick = (s: IndexSeries | null, p: string) => (s && Number.isFinite(s[p]) ? s[p] : null);
  const points: MarketPoint[] = [];
  for (let i = months; i >= 0; i--) {
    const p = monthsBack(asOf, i);
    points.push({ period: p, kfeIst: pick(ist, p), kfeTr: pick(tr, p), cpi: pick(cpi, p), usd: pick(usd, p), goldGr: gold && gold[p] ? gold[p] / 1000 : null, mortgage: pick(mort, p) });
  }
  const last = points[points.length - 1]; const ago = points[points.length - 13];
  const ratio = (a: number | null, b: number | null) => (a && b ? a / b - 1 : null);
  const deflated = (p: MarketPoint, k: 'cpi' | 'usd' | 'goldGr') => (p.kfeIst && p[k] ? p.kfeIst / (p[k] as number) : null);
  const unitPeriods = unit ? Object.keys(unit).filter(p => /Q/.test(p)).sort() : [];
  const latestMonthly = (s: IndexSeries | null) => { if (!s) return null; const ps = Object.keys(s).filter(p => /^\d{4}-\d{2}$/.test(p)).sort(); return ps.length ? s[ps[ps.length - 1]] : null; };
  const goldLatest = latestMonthly(gold);
  return {
    asOf, points,
    unitPriceIst: unitPeriods.length ? { period: unitPeriods[unitPeriods.length - 1], value: unit![unitPeriods[unitPeriods.length - 1]] } : null,
    change12m: { nominal: ratio(last.kfeIst, ago.kfeIst), real: ratio(deflated(last, 'cpi'), deflated(ago, 'cpi')), usd: ratio(deflated(last, 'usd'), deflated(ago, 'usd')), gold: ratio(deflated(last, 'goldGr'), deflated(ago, 'goldGr')), turkey: ratio(last.kfeTr, ago.kfeTr) },
    mortgageNow: latestMonthly(mort), usdNow: latestMonthly(usd), goldNow: goldLatest ? goldLatest / 1000 : null,
  };
}
