// KRB — TCMB EVDS endeks servisi (tarih düzeltmesi). Doğrulanmış uç nokta (2026-11-24):
//   GET https://evds3.tcmb.gov.tr/igmevdsms-dis/series=TP.KFE.TR10&startDate=01-01-2020&endDate=DD-MM-YYYY&type=json
//   Header: key: <EVDS_API_KEY>   → {"items":[{"Tarih":"2026-1","TP_KFE_TR10":"196.70000000"}, …]}
// Seri önbelleği krb_index_series; günde bir yenilenir, anahtar yoksa önbellekle çalışır.
import pool from '../db';
import type { IndexSeries } from './engine';

export const SERIES_ISTANBUL = 'TP.KFE.TR10';
export const SERIES_TURKEY = 'TP.KFE.TR';
export const SERIES_CPI = 'TP.FG.J0';
const REFRESH_MS = 24 * 3600 * 1000;
const lastRefresh = new Map<string, number>();

function fmtDate(d: Date): string { return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`; }

export async function refreshSeries(code: string): Promise<number> {
  const key = process.env.EVDS_API_KEY;
  if (!key) return 0;
  const start = new Date(); start.setFullYear(start.getFullYear() - 6);
  const url = `https://evds3.tcmb.gov.tr/igmevdsms-dis/series=${code}&startDate=${fmtDate(start)}&endDate=${fmtDate(new Date())}&type=json`;
  const res = await fetch(url, { headers: { key } });
  if (!res.ok) throw new Error(`EVDS ${code} HTTP ${res.status}`);
  const json = await res.json() as { items?: Array<Record<string, string>> };
  const col = code.replace(/\./g, '_');
  let n = 0;
  for (const it of json.items || []) {
    const raw = it[col]; const t = it.Tarih;           // "2026-1"
    if (raw == null || !t) continue;
    const [y, m] = t.split('-'); const period = `${y}-${m.padStart(2, '0')}`;
    const v = Number(raw); if (!Number.isFinite(v)) continue;
    await pool.query(`INSERT INTO krb_index_series (series_code, period, value, fetched_at) VALUES ($1,$2,$3,NOW())
                      ON CONFLICT (series_code, period) DO UPDATE SET value=EXCLUDED.value, fetched_at=NOW()`, [code, period, v]);
    n++;
  }
  lastRefresh.set(code, Date.now());
  return n;
}

export async function getIndexSeries(code = SERIES_ISTANBUL): Promise<IndexSeries | null> {
  const stale = (lastRefresh.get(code) ?? 0) < Date.now() - REFRESH_MS;
  if (stale) { try { await refreshSeries(code); } catch (err) { console.warn('[KRB/EVDS] yenileme başarısız:', (err as Error).message); lastRefresh.set(code, Date.now() - REFRESH_MS + 3600_000); } }
  const { rows } = await pool.query(`SELECT period, value FROM krb_index_series WHERE series_code=$1 ORDER BY period`, [code]);
  if (!rows.length) return null;
  const s: IndexSeries = {};
  for (const r of rows) s[r.period] = Number(r.value);
  return s;
}
