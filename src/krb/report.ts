// KRB raporu — kaydetme (krb_reports: girdiler + sonuç + piyasa anlık görüntüsü dondurulur, paylaşım token'ı) ve HTML şablon.
// Şablon hem paylaşım sayfası (/krb/r/:token) hem de PDF (pdf.ts, Chromium) için kullanılır; grafikler sunucuda SVG olarak çizilir
// (dış kütüphane yok → PDF'te de aynı görünür). Kurumsal kimlik: KW Kırmızısı (Pantone 200) + KW Gri (Pantone 424), logo public/img.
// Rapor "danışman görüşü / pazarlama analizi"dir, SPK değerleme raporu değildir — şablon bunu yazar.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import pool from '../db';
import type { Valuation } from './engine';
import { alanKatsayisi } from './kabuller';
import type { DegerlemeSonucu, EmsalSonucu } from './kabuller';
import type { MarketSnapshot, MarketPoint } from './index';

export interface SavedReport {
  id: string; subject_id: string; user_id: string; version: number; inputs: any; result: any;
  share_token: string | null; share_expires_at: Date | null; created_at: Date;
}

// result: yeni motorun (kabuller.ts) çıktısı olduğu gibi dondurulur; inputs: seçenekler + motor
// girdisi (konu) + çapraz referanslar + emsal/konu anlık görüntüsü + piyasa görünümü.
export async function saveReport(userId: string, subject: any, inputs: Record<string, unknown>, result: DegerlemeSonucu, comparables: any[], market: MarketSnapshot | null): Promise<SavedReport> {
  const id = 'rep_' + crypto.randomBytes(6).toString('hex');
  const token = crypto.randomBytes(16).toString('base64url');
  const { rows: v } = await pool.query(`SELECT COALESCE(MAX(version),0)+1 AS v FROM krb_reports WHERE subject_id=$1`, [subject.id]);
  const snapshot = { subject, comparables: comparables.map(c => ({ ...c, raw: undefined })) };
  const { rows } = await pool.query(
    `INSERT INTO krb_reports (id, subject_id, user_id, version, inputs, result, share_token, share_expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() + INTERVAL '90 days') RETURNING *`,
    [id, subject.id, userId, v[0].v, JSON.stringify({ ...inputs, snapshot, market }), JSON.stringify(result), token]);
  return rows[0];
}

export async function getReport(userId: string, id: string): Promise<SavedReport | null> {
  const { rows } = await pool.query(`SELECT * FROM krb_reports WHERE id=$1 AND user_id=$2`, [id, userId]);
  return rows[0] ?? null;
}

export async function listReports(userId: string, subjectId?: string) {
  // value: yeni motor 'deger' yazar; eski raporlar 'valueWithPremium' ile kaydedildi (geriye uyum).
  const { rows } = await pool.query(
    `SELECT r.id, r.subject_id, r.version, r.created_at, r.share_token, r.viewed_count, COALESCE(r.result->>'deger', r.result->>'valueWithPremium')::numeric AS value, r.inputs->'konu'->>'islem' AS islem, s.title
       FROM krb_reports r JOIN krb_subjects s ON s.id = r.subject_id WHERE r.user_id=$1 ${subjectId ? 'AND r.subject_id=$2' : ''} ORDER BY r.created_at DESC LIMIT 100`,
    subjectId ? [userId, subjectId] : [userId]);
  return rows;
}

export async function getReportByToken(token: string): Promise<(SavedReport & { agent_name: string | null; agent_email: string | null }) | null> {
  const { rows } = await pool.query(
    `SELECT r.*, u.name AS agent_name, u.email AS agent_email FROM krb_reports r JOIN users u ON u.id = r.user_id
      WHERE r.share_token=$1 AND (r.share_expires_at IS NULL OR r.share_expires_at > NOW())`, [token]);
  if (!rows.length) return null;
  await pool.query(`UPDATE krb_reports SET viewed_count = viewed_count + 1 WHERE id=$1`, [rows[0].id]);
  return rows[0];
}

// ─── Yardımcılar ─────────────────────────────────────────────────────────────
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const tl = (n: unknown) => (n == null ? '—' : Number(n).toLocaleString('tr-TR') + ' ₺');
const num = (n: unknown, d = 0) => (n == null ? '—' : Number(n).toLocaleString('tr-TR', { maximumFractionDigits: d }));
const pct = (x: number | null | undefined, d = 0) => (x == null ? '—' : (x > 0 ? '+' : '') + (x * 100).toFixed(d).replace('.', ',') + '%');
const KIND: Record<string, string> = { active: 'Aktif ilan', passive: 'Yayından kalkmış', sold: 'Gerçekleşen satış' };
const SIG: Record<string, string> = { passive_fast: 'hızlı kapandı', passive: 'pasif', passive_stale: 'uzun süre kaldı', active: 'aktif', active_slow: 'yavaş', active_stale: 'yorgun ilan', sold: 'satış' };
const MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const periodLabel = (p: string, long = false) => { const [y, m] = p.split('-'); return /Q/.test(m) ? `${y} ${m.replace('Q', '')}. çeyrek` : long ? `${MONTHS_TR[Number(m) - 1]} ${y}` : `${MONTHS_TR[Number(m) - 1]} ${y.slice(2)}`; };

// Kurumsal renkler (kurumsal_kimlik_klavuzu_2020: kw Kırmızısı Pantone 200, kw Gri Pantone 424)
const C = { red: '#B40101', ink: '#3E4348', gray: '#6D7073', line: '#E3E5E7', soft: '#F5F6F7', gold: '#B8860B', blue: '#2F6B9A', green: '#2E7D4F' };

let logoCache: string | null = null;
function logoDataUri(): string {
  if (logoCache) return logoCache;
  try { logoCache = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'img', 'platin-karma-logo.png')).toString('base64'); }
  catch { logoCache = ''; }
  return logoCache;
}

// ─── SVG çizgi grafiği ───────────────────────────────────────────────────────
interface Series { name: string; color: string; values: (number | null)[]; dash?: boolean }
function lineChart(opts: { w: number; h: number; labels: string[]; series: Series[]; yFmt?: (v: number) => string; baseline?: number }): string {
  const { w, h, labels, series } = opts; const yFmt = opts.yFmt || (v => num(v));
  const padL = 46, padR = 14, padT = 12, padB = 30;
  const all = series.flatMap(s => s.values.filter((v): v is number => v != null));
  if (!all.length) return `<div class="note">Seri verisi yok.</div>`;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (opts.baseline != null) { lo = Math.min(lo, opts.baseline); hi = Math.max(hi, opts.baseline); }
  const span = hi - lo || 1; lo -= span * 0.08; hi += span * 0.08;
  const n = labels.length;
  const x = (i: number) => padL + (i / Math.max(1, n - 1)) * (w - padL - padR);
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
  const ticks = 4; let grid = '';
  for (let t = 0; t <= ticks; t++) { const v = lo + (hi - lo) * t / ticks; grid += `<line x1="${padL}" x2="${w - padR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${C.line}"/><text x="${padL - 6}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${C.gray}">${esc(yFmt(v))}</text>`; }
  if (opts.baseline != null) grid += `<line x1="${padL}" x2="${w - padR}" y1="${y(opts.baseline).toFixed(1)}" y2="${y(opts.baseline).toFixed(1)}" stroke="${C.gray}" stroke-dasharray="3 3"/>`;
  const step = n > 14 ? 6 : n > 8 ? 3 : 1; let xl = '';
  for (let i = 0; i < n; i++) if (i % step === 0 || i === n - 1) xl += `<text x="${x(i).toFixed(1)}" y="${h - 10}" text-anchor="${i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'}" font-size="9.5" fill="${C.gray}">${esc(periodLabel(labels[i]))}</text>`;
  let paths = '';
  for (const s of series) {
    let d = ''; let pen = false; let lastI = -1;
    s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)} `; pen = true; lastI = i; });
    if (!d) continue;
    paths += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" ${s.dash ? 'stroke-dasharray="5 3"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
    if (lastI >= 0) paths += `<circle cx="${x(lastI).toFixed(1)}" cy="${y(s.values[lastI]!).toFixed(1)}" r="3" fill="${s.color}"/>`;
  }
  const legend = series.map(s => `<span class="lg"><i style="background:${s.color}${s.dash ? ';height:0;border-top:2px dashed ' + s.color : ''}"></i>${esc(s.name)}</span>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" preserveAspectRatio="xMidYMid meet" font-family="inherit">${grid}${xl}${paths}</svg><div class="legend">${legend}</div>`;
}

function marketSection(m: MarketSnapshot | null | undefined): string {
  if (!m || !m.points.length) return '';
  const pts: MarketPoint[] = m.points; const labels = pts.map(p => p.period);
  const first = (f: (p: MarketPoint) => number | null) => { for (const p of pts) { const v = f(p); if (v) return v; } return null; };
  const norm = (f: (p: MarketPoint) => number | null) => { const b = first(f); return pts.map(p => { const v = f(p); return v && b ? v / b * 100 : null; }); };
  const kfe = (p: MarketPoint) => p.kfeIst;
  const real = (p: MarketPoint) => (p.kfeIst && p.cpi ? p.kfeIst / p.cpi : null);
  const inUsd = (p: MarketPoint) => (p.kfeIst && p.usd ? p.kfeIst / p.usd : null);
  const inGold = (p: MarketPoint) => (p.kfeIst && p.goldGr ? p.kfeIst / p.goldGr : null);
  const chartA = lineChart({ w: 920, h: 260, labels, baseline: 100, series: [
    { name: 'TL (nominal)', color: C.red, values: norm(kfe) },
    { name: 'Enflasyondan arındırılmış (TÜFE)', color: C.ink, values: norm(real), dash: true },
    { name: 'Dolar bazında', color: C.blue, values: norm(inUsd) },
    { name: 'Altın bazında', color: C.gold, values: norm(inGold) },
  ] });
  const chartB = lineChart({ w: 450, h: 210, labels, baseline: 100, series: [
    { name: 'İstanbul', color: C.red, values: norm(kfe) }, { name: 'Türkiye', color: C.gray, values: norm(p => p.kfeTr) },
  ] });
  const chartC = lineChart({ w: 450, h: 210, labels, yFmt: v => `%${num(v, 0)}`, series: [{ name: 'Konut kredisi faizi (yıllık, %)', color: C.ink, values: pts.map(p => p.mortgage) }] });
  const d = m.change12m;
  const tile = (lbl: string, val: string, sub: string) => `<div class="tile"><div class="lbl">${esc(lbl)}</div><div class="val">${esc(val)}</div><div class="sub">${esc(sub)}</div></div>`;
  const startLbl = periodLabel(labels[0], true), endLbl = periodLabel(m.asOf, true);
  return `<section class="market">
<h2>Piyasa görünümü — İstanbul konut fiyatları</h2>
<p class="note">Son 12 ayda (${esc(periodLabel(labels[labels.length - 13], true))} → ${esc(endLbl)}) İstanbul'da konut fiyatları nominal olarak ${esc(pct(d.nominal, 1))} değişti; enflasyondan arındırıldığında ${esc(pct(d.real, 1))}, dolar bazında ${esc(pct(d.usd, 1))}, altın bazında ${esc(pct(d.gold, 1))}. Türkiye geneli nominal ${esc(pct(d.turkey, 1))}.</p>
<div class="tiles">
  ${tile('12 ay · nominal (TL)', pct(d.nominal, 1), 'TCMB Konut Fiyat Endeksi, İstanbul')}
  ${tile('12 ay · reel (TÜFE)', pct(d.real, 1), 'Enflasyondan arındırılmış')}
  ${tile('12 ay · dolar bazında', pct(d.usd, 1), m.usdNow ? `Dolar ${num(m.usdNow, 2)} ₺ (aylık ort.)` : '')}
  ${tile('12 ay · altın bazında', pct(d.gold, 1), m.goldNow ? `Gram altın ${num(m.goldNow, 0)} ₺ (aylık ort.)` : '')}
  ${tile('Konut kredisi faizi', m.mortgageNow != null ? `%${num(m.mortgageNow, 1)}` : '—', 'Yıllık, bankalar ağırlıklı ortalaması')}
  ${m.unitPriceIst ? tile('İstanbul ort. birim fiyat', `${num(m.unitPriceIst.value, 0)} ₺/m²`, `TCMB değerleme raporları, ${periodLabel(m.unitPriceIst.period)}`) : ''}
</div>
<div class="chart"><div class="ct">Konut fiyatları farklı ölçeklerde (${esc(startLbl)} = 100)</div>${chartA}
  <div class="note">Nominal çizgi TL fiyatın seyridir. Diğer üç çizgi aynı endeksin TÜFE, dolar kuru ve gram altın fiyatına bölünmüş hâlidir: "bir konut kaç dolar / kaç gram altın eder" sorusunun cevabı.</div></div>
<div class="charts2">
  <div class="chart"><div class="ct">İstanbul ve Türkiye endeksi (${esc(startLbl)} = 100)</div>${chartB}</div>
  <div class="chart"><div class="ct">Konut kredisi faizi</div>${chartC}<div class="note">Faiz düştükçe krediyle alım kolaylaşır ve talep artar; yüksek faiz dönemlerinde nakit alıcı belirleyicidir.</div></div>
</div>
<p class="src">Kaynaklar: TCMB EVDS — Konut Fiyat Endeksi (TP.KFE.TR10, TP.KFE.TR), TÜFE (TÜİK, 2003=100), USD/TRY döviz alış aylık ortalama, BİST altın kapanış TL/gr aylık ortalama, konut kredisi ağırlıklı ortalama faiz; son veri ${esc(endLbl)}.</p>
</section>`;
}

// ─── HTML şablon ─────────────────────────────────────────────────────────────
// Yeni raporlar "Değerleme kabulleri v1.0" motorunun çıktısıyla kaydedilir (result.emsaller[]) ve
// renderKabullerReport ile çizilir. Şablon yenilenmeden ÖNCE kaydedilmiş raporlar eski motorun
// (engine.ts Valuation) şeklindedir; onlar renderLegacyReport ile çizilmeye devam eder, böylece
// eski paylaşım linkleri ve PDF'leri kırılmaz. Ayrım: result.emsaller dizisi var mı?
export function renderReportHtml(r: SavedReport & { agent_name?: string | null; agent_email?: string | null }, opts: { brand?: string; market?: MarketSnapshot | null } = {}): string {
  return r.result && Array.isArray(r.result.emsaller) ? renderKabullerReport(r, opts) : renderLegacyReport(r, opts);
}

// İki şablonun ortak CSS'i (kurumsal kimlik: KW Kırmızısı başlık çizgileri, Inter gövde).
const SHARED_CSS = `
  :root{--red:${C.red};--ink:${C.ink};--gray:${C.gray};--line:${C.line};--soft:${C.soft}}
  *{box-sizing:border-box}body{margin:0;font-family:Inter,"Segoe UI",Roboto,"Noto Sans",system-ui,Arial,sans-serif;color:var(--ink);background:#fff;font-size:13px;line-height:1.45}
  .page{max-width:1000px;margin:0 auto;padding:30px 40px}
  header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid var(--red);padding-bottom:14px;margin-bottom:22px}
  header img{height:46px;width:auto;display:block}.brandtxt{font-size:20px;font-weight:800;color:var(--red)}
  .rtitle{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--gray);margin-top:8px}
  .meta{color:var(--gray);font-size:12px;text-align:right;line-height:1.5}
  h1{font-size:22px;margin:0 0 4px;letter-spacing:-.01em}h2{font-size:14px;margin:26px 0 10px;padding-bottom:5px;border-bottom:1px solid var(--line);text-transform:uppercase;letter-spacing:.06em;color:var(--ink)}
  h2::before{content:"";display:inline-block;width:10px;height:10px;background:var(--red);margin-right:8px;vertical-align:-0.5px}
  .hero{display:grid;grid-template-columns:1.2fr 1fr;gap:18px;margin:18px 0}
  .box{background:var(--soft);border-radius:10px;padding:16px 18px}.box .lbl,.tile .lbl{font-size:10.5px;letter-spacing:.07em;text-transform:uppercase;color:var(--gray)}
  .big{font-size:30px;font-weight:800;letter-spacing:-.02em;margin:2px 0;color:var(--red)}.range{color:var(--gray)}
  .kv{display:grid;grid-template-columns:1fr auto;gap:4px 14px;font-size:13px}.kv b{font-variant-numeric:tabular-nums}
  .conf{display:inline-block;padding:2px 9px;border-radius:999px;font-weight:700;font-size:12px}.A{background:#e5f3ea;color:#1f6b3c}.B{background:#fdf1e0;color:#8a5200}.C{background:#fbe6e6;color:#8f1a1a}
  table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;font-size:10.5px;letter-spacing:.05em;text-transform:uppercase;color:var(--gray);padding:6px 6px;border-bottom:2px solid var(--ink)}
  td{padding:7px 6px;border-bottom:1px solid var(--line);vertical-align:top}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.sub{font-size:11px;color:var(--gray)}
  .note{font-size:12px;color:var(--gray)}.warn{background:#fdf1e0;color:#8a5200;border-radius:8px;padding:8px 10px;font-size:12px;margin:8px 0}
  .list{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.list .box{padding:12px 14px}.list .big{font-size:20px;color:var(--ink)}.list .box:nth-child(2) .big{color:var(--red)}
  .tiles{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin:10px 0 14px}.tile{background:var(--soft);border-radius:8px;padding:10px 12px}.tile .val{font-size:19px;font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums;margin:2px 0}.tile .sub{font-size:10.5px}
  .chart{margin:8px 0 14px}.ct{font-size:12px;font-weight:700;margin-bottom:4px}.charts2{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  .legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:11px;color:var(--gray);margin-top:2px}.lg i{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:5px;border-radius:2px}
  .src{font-size:10.5px;color:var(--gray);margin-top:6px}
  .disc{margin-top:30px;padding-top:12px;border-top:1px solid var(--line);font-size:11px;color:var(--gray)}
  footer{display:flex;justify-content:space-between;align-items:center;margin-top:18px;padding-top:10px;border-top:3px solid var(--red);font-size:11px;color:var(--gray)}
  .toolbar{position:sticky;top:0;background:#fff;border-bottom:1px solid var(--line);padding:8px 40px;display:flex;gap:8px;justify-content:flex-end;z-index:2}
  .btn{background:var(--red);color:#fff;border:none;border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer}
  @media print{.page{padding:0;max-width:none}.noprint{display:none}body{font-size:11.5px}h2{page-break-after:avoid}tr{page-break-inside:avoid}.chart,.tiles,.hero,.list{page-break-inside:avoid}.tile .val{font-size:16px}thead{display:table-header-group}}
  @media (max-width:700px){.hero,.charts2,.list{grid-template-columns:1fr}.tiles{grid-template-columns:repeat(2,1fr)}.page{padding:20px 16px}.toolbar{padding:8px 16px}}`;

// Yeni şablona özgü ekler: kural sonucu rozetleri, elenen satırların soluklaştırılması.
const KABULLER_CSS = `
  .tag{display:inline-block;font-size:10px;padding:1px 6px;border-radius:999px;background:#eef0f2;color:var(--gray);white-space:nowrap;margin:0 2px 2px 0}
  .tag.sec{background:#e5f3ea;color:#1f6b3c}.tag.ele{background:#fbe6e6;color:#8f1a1a}.tag.warn{background:#fdf1e0;color:#8a5200}.tag.man{background:#e8eefc;color:#1d4ed8}
  tr.dim td{opacity:.6}
  .rulecell{min-width:170px;white-space:normal}`;

// Eski şablona özgü ekler (düzeltme/sinyal sütunları).
const LEGACY_CSS = `
  td:first-child{min-width:150px}td:first-child .sub{white-space:normal}.adj{white-space:normal;max-width:230px;font-size:11px;color:var(--gray)}`;

const ISLEM_TR: Record<string, string> = { satilik: 'Satılık', kiralik: 'Kiralık' };
const TIP_TR: Record<string, string> = { konut: 'Konut', ofis_ticari: 'Ofis / Ticari', bina: 'Bina', otel: 'Otel', arsa: 'Arsa', tarla: 'Tarla' };

// Oran yazımı: 0.15 → "%15", -0.05 → "−%5"; isaretli=true pozitifte "+%" yazar (düzeltme için).
const oran = (x: number, isaretli = false) =>
  (x < 0 ? '−%' : isaretli && x > 0 ? '+%' : '%') + String(Math.round(Math.abs(x) * 1000) / 10).replace('.', ',');

// §5.4 hesap alanı dökümü — motorla aynı katsayı tablosu (kabuller.alanKatsayisi) kullanılır.
function alanDokumu(konu: any): string {
  if (!konu) return '—';
  if (konu.tip === 'arsa' || konu.tip === 'tarla') return `parsel alanı ${num(konu.net_m2, 1)} m²`;
  const a: any[] = konu.alanlar || [];
  if (a.length) return a.map(x => `${esc(x.ad)} ${num(x.m2, 1)} m² × ${String(x.katsayi ?? alanKatsayisi(x.ad)).replace('.', ',')}`).join(' + ') + ' (balkon ve teras dışındakiler × 1,30)';
  if (konu.brut_m2 != null) return `brüt ${num(konu.brut_m2, 1)} m² (danışman girdi)`;
  if (konu.net_m2 != null) return `net ${num(konu.net_m2, 1)} m² × 1,30`;
  return '—';
}

// ─── Yeni şablon: "Değerleme kabulleri v1.0" raporu ──────────────────────────
// result: DegerlemeSonucu; inputs: { secenekler, konu, crossChecks, snapshot:{subject, comparables}, market }.
// Emsal tablosu belgenin 8. bölümündeki örnek tabloların düzenini izler ("Kural sonucu" sütunu).
function renderKabullerReport(r: SavedReport & { agent_name?: string | null; agent_email?: string | null }, opts: { brand?: string; market?: MarketSnapshot | null } = {}): string {
  const v: DegerlemeSonucu = r.result;
  const inp = r.inputs || {};
  const konu = inp.konu || {};
  const sec = inp.secenekler || {};
  const s = inp.snapshot?.subject || {};
  const comps: any[] = inp.snapshot?.comparables || [];
  const crossChecks: Array<{ name: string; tlM2: number | null }> = inp.crossChecks || [];
  const byId = Object.fromEntries(comps.map(c => [c.id, c]));
  const brand = opts.brand || 'KW Platin & Karma';
  const market: MarketSnapshot | null = opts.market ?? inp.market ?? null;
  const date = new Date(r.created_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  const logo = logoDataUri();
  const kiralik = konu.islem === 'kiralik';
  const ek = kiralik ? ' ₺/ay' : ' ₺';
  const para = (n: unknown) => (n == null ? '—' : num(n) + ek);
  const benzerModu = sec.secim === 'benzer12';
  const yontemAd = sec.ortalamaYontemi === 'medyan' ? 'medyan' : 'düz ortalama';
  const elleSecilen = new Set<string>(Array.isArray(sec.elleSecilen) ? sec.elleSecilen : []);
  const secili = v.emsaller.filter(e => e.sonuc === 'secili');
  // Seçililer üstte, grup içinde giriş sırası korunur (sort kararlıdır).
  const sirali = [...v.emsaller].sort((a, b) => (b.sonuc === 'secili' ? 1 : 0) - (a.sonuc === 'secili' ? 1 : 0));
  const durumTr = (c: any) => (c.tenure === 'rent' ? 'Kiralık ilan' : c.kind === 'sold' ? 'Gerçekleşen satış' : c.kind === 'passive' ? 'Yayından kalkmış' : 'Satılık ilan');

  const sonucHtml = (e: EmsalSonucu) => [
    e.sonuc === 'secili'
      ? `<span class="tag sec">seçili</span>${elleSecilen.has(e.id) ? ' <span class="tag man">danışman seçti</span>' : ''}`
      : `<span class="tag ${e.neden === 'danışman çıkardı' ? 'man' : 'ele'}">${esc(e.neden || 'elendi')}</span>`,
    ...(e.uyarilar || []).map(u => `<span class="tag warn">uyarı: ${esc(u)}</span>`),
    ...(e.bilinmeyen || []).map(b => `<span class="tag">${esc(b)}</span>`),
  ].join(' ');

  const row = (e: EmsalSonucu, i: number) => {
    const c = byId[e.id] || {};
    const m2 = c.brut_m2 ?? (c.net_m2 != null ? Math.round(c.net_m2 * 1.3) : null); // motorun kullandığı brüt m²
    return `<tr${e.sonuc === 'elendi' ? ' class="dim"' : ''}>
      <td class="n">${i + 1}</td>
      <td class="rulecell">${sonucHtml(e)}</td>
      <td>${durumTr(c)}<div class="sub">${esc(c.portal || '')}${c.devren ? ' · devren' : ''}</div></td>
      <td>${esc(String(c.mahalle || '—').replace(/\s*Mahallesi$/i, ''))}</td>
      <td class="n">${num(m2)}</td><td>${esc(c.oda || '—')}</td><td>${esc(c.kat ?? '—')}${c.toplam_kat ? '/' + c.toplam_kat : ''}</td><td class="n">${c.bina_yasi ?? '—'}</td>
      <td class="n">${c.price == null ? '—' : num(c.price) + (c.tenure === 'rent' ? ' ₺/ay' : ' ₺')}</td><td class="n">${num(Math.round(e.m2Fiyati))}</td>
      ${benzerModu ? `<td class="n">${e.benzerlik != null ? '%' + e.benzerlik : '—'}</td>` : ''}
      <td class="n">${(c.price_date || '').slice(0, 10)}</td>
    </tr>`;
  };
  const thead = `<thead><tr><th class="n">#</th><th>Kural sonucu</th><th>Tür</th><th>Mahalle</th><th class="n">Brüt m²</th><th>Oda</th><th>Kat / bina</th><th class="n">Yaş</th><th class="n">Fiyat</th><th class="n">₺/m²</th>${benzerModu ? '<th class="n">Benzerlik</th>' : ''}<th class="n">Tarih</th></tr></thead>`;

  return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KRB Raporu — ${esc(s.title || s.mahalle || '')}</title>
<style>${SHARED_CSS}${KABULLER_CSS}</style></head><body>
<div class="toolbar noprint"><button class="btn" onclick="window.print()">Yazdır / PDF</button></div>
<div class="page">
<header><div>${logo ? `<img src="${logo}" alt="${esc(brand)}">` : `<div class="brandtxt">${esc(brand)}</div>`}<div class="rtitle">Karşılaştırmalı Rayiç Bedel (KRB) Raporu</div></div>
  <div class="meta">${esc(date)}<br>Hazırlayan: ${esc(r.agent_name || r.agent_email || '')}<br>Rapor no: ${esc(r.id)} · v${r.version}</div></header>

<h1>${esc(s.title || 'Konu mülk')}</h1>
<div class="note">${esc([s.adres, s.mahalle, s.ilce].filter(Boolean).join(', '))}${konu.islem ? ` · ${ISLEM_TR[konu.islem] || esc(konu.islem)}` : ''}${konu.tip ? ` · ${TIP_TR[konu.tip] || esc(konu.tip)}` : ''}</div>

<div class="hero">
  <div class="box"><div class="lbl">${kiralik ? 'Rayiç kira aralığı' : 'Rayiç değer aralığı'}</div>
    <div class="big">${v.aralik ? `${num(v.aralik.alt)} – ${num(v.aralik.ust)}${ek}` : '—'}</div>
    <div class="range">Hesaplanan değer ${para(v.deger)} · tek rakam önerisi ${para(v.tekRakam)}</div>
    <div class="note" style="margin-top:8px">${secili.length} emsal kullanıldı (${benzerModu ? 'en benzer 12 seçimi' : 'kural seçimi'}, ${yontemAd}); ${v.emsaller.length} ilan incelendi.</div>
    ${v.uyarilar.length ? `<div class="warn">${v.uyarilar.map(esc).join(' · ')}</div>` : ''}
    <div class="note" style="margin-top:8px"><b>Bu hesap rayiç değeri verir; ilan fiyatını danışman mal sahibiyle belirler.</b></div>
  </div>
  <div class="box"><div class="lbl">Konu mülk</div>
    <div class="kv"><span>İşlem / tip</span><b>${ISLEM_TR[konu.islem] || '—'} / ${TIP_TR[konu.tip] || '—'}</b>
    <span>Net / brüt m²</span><b>${num(s.net_m2)} / ${num(s.brut_m2)}</b>
    <span>Hesap alanı</span><b>${v.hesapAlani != null ? num(v.hesapAlani, 1) + ' m²' : '—'}</b>
    <span>Oda</span><b>${esc(s.oda || '—')}</b><span>Kat</span><b>${esc(s.kat || '—')}${s.toplam_kat ? ' / ' + s.toplam_kat : ''}</b>
    <span>Bina yaşı</span><b>${s.bina_yasi ?? '—'}</b><span>Yapı durumu</span><b>${esc(konu.yapi_durumu || '—')}</b>
    <span>Asansör / otopark / site</span><b>${[s.asansor, s.otopark, s.site].map(x => x == null ? '?' : x ? 'var' : 'yok').join(' / ')}</b></div></div>
</div>

<h2>Hesap — şeffaf döküm</h2>
<div class="kv">
  <span>Seçili emsallerin ₺/m² ${sec.ortalamaYontemi === 'medyan' ? 'medyanı' : 'ortalaması'} (ham)</span><b>${v.ortalama != null ? num(Math.round(v.ortalama)) + ' ₺/m²' : '—'}</b>
  <span>Pazarlık payı</span><b>−${oran(v.pazarlik)}</b>
  <span>Düzeltme (danışman kararı)</span><b>${v.duzeltme ? oran(v.duzeltme, true) : '—'}</b>
  <span>Birim = ortalama × (1 − pazarlık) × (1 + düzeltme)</span><b>${v.birim != null ? num(Math.round(v.birim)) + ' ₺/m²' : '—'}</b>
  <span>Hesap alanı</span><b>${v.hesapAlani != null ? num(v.hesapAlani, 1) + ' m²' : '—'}</b>
  <span>Değer = birim × hesap alanı</span><b>${para(v.deger)}</b>
  <span>Aralık (üst: yukarı yuvarlı · alt: değerin %5 altı)</span><b>${v.aralik ? `${num(v.aralik.alt)} – ${num(v.aralik.ust)}${ek}` : '—'}</b>
</div>
<p class="note">Hesap alanı: ${alanDokumu(konu)}. Gerçekleşen satış emsallerinin m² fiyatı ÷(1 − pazarlık) ile ilan fiyatı düzeyine getirilir; pazarlık iki kez düşülmez.</p>

<h2>Emsaller ve kural sonucu (${secili.length} seçili / ${v.emsaller.length} incelenen)</h2>
<table>${thead}<tbody>${sirali.map(row).join('')}</tbody></table>
<p class="note">Eleme nedenleri ve uyarılar "Değerleme kabulleri v1.0" belgesinin kurallarıdır (eleme: kopya, işlem türü, mülk tipi, zemin seviyesi, kat bandı, m², devren, mükerrer, aykırı fiyat; uyarı: oda, mahalle, yaş, yüksek bina, uç fiyat — uyarılı emsal seçili kalır). Danışmanın elle seçtiği ya da çıkardığı emsale hiçbir kural dokunmaz.</p>

${marketSection(market)}

<h2>Çapraz kontroller ve kaynaklar</h2>
<div class="kv">${crossChecks.map(c => `<span>${esc(c.name)}</span><b>${c.tlM2 != null ? num(Math.round(c.tlM2)) + ' ₺/m²' : '—'}</b>`).join('')}
<span>Emsal kaynağı</span><b>Portal ilanları (Fizbot üzerinden), ofis kapanış kayıtları</b>
<span>Değerleme kuralları</span><b>"Değerleme kabulleri" v1.0 — KW Platin &amp; Karma</b></div>
<p class="note">Çapraz kontroller bilgilendirme amaçlıdır; değer hesabını etkilemez.</p>

<div class="disc"><b>Bu belge bir pazarlama analizidir.</b> Sermaye Piyasası Kurulu lisanslı bir değerleme raporu değildir; kamuya açık ilan verileri, ofis kapanış kayıtları ve TCMB endeksleriyle, ${esc(brand)} danışmanının mesleki görüşü olarak hazırlanmıştır. Nihai satış fiyatı piyasa koşullarına, pazarlığa ve mülkün yerinde görülen durumuna göre değişir. Emsal ilanların mülk sahibi bilgileri raporda yer almaz; ilan fiyatları kaynak portallardan alınmıştır. Her ofis bağımsız olarak sahip olunur ve işletilir.</div>
<footer><span>${esc(brand)} · Keller Williams</span><span>${esc(r.agent_name || '')}${r.agent_email ? ' · ' + esc(r.agent_email) : ''}</span></footer>
</div></body></html>`;
}

// ─── Eski şablon (geriye uyum) ───────────────────────────────────────────────
// Yalnız şablon yenilenmeden önce kaydedilmiş raporlar için; yeni rapor bu şekle kaydedilmez.
function renderLegacyReport(r: SavedReport & { agent_name?: string | null; agent_email?: string | null }, opts: { brand?: string; market?: MarketSnapshot | null } = {}): string {
  const v: Valuation = r.result; const inp = r.inputs; const s = inp.snapshot?.subject || {}; const comps: any[] = inp.snapshot?.comparables || [];
  const byId = Object.fromEntries(comps.map(c => [c.id, c]));
  const selected = v.comps.filter(c => c.selected);
  const excludedAll = v.comps.filter(c => !c.selected).sort((a, b) => b.score.total - a.score.total);
  const excluded = excludedAll.slice(0, 12);
  const excludedMore = excludedAll.length - excluded.length;
  const brand = opts.brand || 'KW Platin & Karma';
  const market: MarketSnapshot | null = opts.market ?? inp.market ?? null;
  const date = new Date(r.created_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  const logo = logoDataUri();
  const passiveN = selected.filter(e => e.kind !== 'active').length, activeN = selected.length - passiveN;
  const row = (e: any) => { const c = byId[e.id] || {}; return `<tr>
    <td><span style="white-space:nowrap">${KIND[e.kind] || e.kind}</span><div class="sub">${esc(SIG[e.signal.cls] || '')} · ${esc(String(c.mahalle || '').replace(/\s*Mahallesi$/i, ''))}</div></td>
    <td class="n">${num(c.net_m2)} / ${num(c.brut_m2)}</td><td>${esc(c.oda || '')}</td><td>${esc(c.kat || '')}${c.toplam_kat ? '/' + c.toplam_kat : ''}</td><td class="n">${c.bina_yasi ?? '—'}</td>
    <td class="n">${tl(c.price)}</td><td class="n">${num(e.tlM2)}</td>
    <td class="n"><b>${num(e.adjustedTlM2)}</b><div class="adj">${e.adjustments.map((a: any) => `${esc(a.name)} ${pct(a.pct)}`).join(', ') || 'düzeltme yok'}</div></td>
    <td class="n">${(c.price_date || '').slice(0, 10)}</td><td class="n">${c.days_on_market ?? '—'}</td><td class="n">${num(c.distance_m)} m</td><td class="n">${e.score.total}</td>
  </tr>`; };
  const thead = `<thead><tr><th>Emsal</th><th class="n">Net / brüt m²</th><th>Oda</th><th>Kat</th><th class="n">Yaş</th><th class="n">Fiyat</th><th class="n">₺/m²</th><th class="n">Düzeltilmiş ₺/m²</th><th class="n">Tarih</th><th class="n">Gün</th><th class="n">Mesafe</th><th class="n">Benzerlik</th></tr></thead>`;
  return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KRB Raporu — ${esc(s.title || s.mahalle || '')}</title>
<style>${SHARED_CSS}${LEGACY_CSS}</style></head><body>
<div class="toolbar noprint"><button class="btn" onclick="window.print()">Yazdır / PDF</button></div>
<div class="page">
<header><div>${logo ? `<img src="${logo}" alt="${esc(brand)}">` : `<div class="brandtxt">${esc(brand)}</div>`}<div class="rtitle">Karşılaştırmalı Rayiç Bedel (KRB) Raporu</div></div>
  <div class="meta">${esc(date)}<br>Hazırlayan: ${esc(r.agent_name || r.agent_email || '')}<br>Rapor no: ${esc(r.id)} · v${r.version}</div></header>

<h1>${esc(s.title || 'Konu mülk')}</h1>
<div class="note">${esc([s.adres, s.mahalle, s.ilce].filter(Boolean).join(', '))}</div>

<div class="hero">
  <div class="box"><div class="lbl">Olası satış değeri${v.premiumPct ? ` (şerefiye ${pct(v.premiumPct)} dahil)` : ''}</div>
    <div class="big">${tl(v.valueWithPremium)}</div>
    <div class="range">Aralık ${tl(v.lowWithPremium)} – ${tl(v.highWithPremium)} · ${num(v.medianTlM2)} ₺/m² × ${num(s.net_m2)} m² net</div>
    <div style="margin-top:10px"><span class="conf ${v.confidence}">Güven ${v.confidence}</span> <span class="note">${esc(v.confidenceNotes.join(' · '))}</span></div>
    <div class="note" style="margin-top:8px">${selected.length} emsal kullanıldı (${passiveN} yayından kalkmış/satılmış, ${activeN} aktif ilan), ${v.comps.length} ilan incelendi.</div>
    ${inp.premiumNote ? `<div class="note" style="margin-top:6px">Şerefiye gerekçesi: ${esc(inp.premiumNote)}</div>` : ''}
  </div>
  <div class="box"><div class="lbl">Konu mülk</div>
    <div class="kv"><span>Net / brüt m²</span><b>${num(s.net_m2)} / ${num(s.brut_m2)}</b><span>Oda</span><b>${esc(s.oda || '—')}</b><span>Kat</span><b>${esc(s.kat || '—')}${s.toplam_kat ? ' / ' + s.toplam_kat : ''}</b>
    <span>Bina yaşı</span><b>${s.bina_yasi ?? '—'}</b><span>Cephe</span><b>${esc(s.cephe || '—')}</b><span>Asansör / otopark / site</span><b>${[s.asansor, s.otopark, s.site].map(x => x == null ? '?' : x ? 'var' : 'yok').join(' / ')}</b>
    <span>Durum</span><b>${esc(s.durum || '—')}</b></div></div>
</div>

<h2>Liste fiyatı önerisi</h2>
${v.listPrice ? `<div class="list">
  <div class="box"><div class="lbl">Hızlı satış</div><div class="big">${tl(v.listPrice.fast)}</div><div class="note">Yoğun ilgi, kısa sürede kapanış</div></div>
  <div class="box"><div class="lbl">Piyasa (önerilen)</div><div class="big">${tl(v.listPrice.market)}</div><div class="note">Pazarlık payı bırakılmış standart konum</div></div>
  <div class="box"><div class="lbl">İddialı</div><div class="big">${tl(v.listPrice.ambitious)}</div><div class="note">Uzayan süre ve "yorgun ilan" riski</div></div>
</div>` : '<div class="note">Yeterli emsal olmadığı için liste önerisi üretilmedi.</div>'}
<p class="note">Doğru fiyatla çıkan ilanlar ilk 2–3 haftada en yüksek ilgiyi görür; piyasanın üstünde çıkan ilan bu pencereyi kaçırır ve sonradan yapılan indirimler alıcı gözünde "sorunlu mülk" algısı yaratır.</p>

${marketSection(market)}

<h2>Değerlemede kullanılan emsaller (${selected.length})</h2>
<table>${thead}<tbody>${selected.map(row).join('')}</tbody></table>
<p class="note">Düzeltmeler emsale uygulanır: tarih (TCMB İstanbul Konut Fiyat Endeksi ile bugüne taşıma), pazarlık payı (ilan fiyatı → beklenen satış), nitelik farkları (kat, asansör, otopark, site, bina yaşı). Ağırlık = yayında kalma süresi/fiyat sinyali × benzerlik puanı; değer, düzeltilmiş ₺/m² değerlerinin ağırlıklı medyanıdır.</p>

${excluded.length ? `<h2>İncelenen ama kullanılmayan emsaller (${excludedAll.length}${excludedMore ? `, en benzer ${excluded.length} tanesi listelendi` : ''})</h2>
<table>${thead}<tbody>${excluded.map(e => row(e).replace('<tr>', `<tr style="opacity:.75">`).replace('<div class="sub">', `<div class="sub">${e.outlier ? (e.outlier === 'low' ? 'aykırı (çok düşük) · ' : e.outlier === 'high' ? 'aykırı (çok yüksek) · ' : 'veri hatası · ') : ''}`)).join('')}</tbody></table>` : ''}

<h2>Yöntem ve çapraz kontroller</h2>
<div class="kv">${v.crossChecks.map(c => `<span>${esc(c.name)}</span><b>${num(c.tlM2 && Math.round(c.tlM2))} ₺/m² ${c.diffPct != null ? `(fark ${c.diffPct > 0 ? '+' : ''}${c.diffPct}%)` : ''}</b>`).join('')}
<span>Tarih düzeltmesi kaynağı</span><b>TCMB Konut Fiyat Endeksi (İstanbul, TR10)</b><span>Emsal kaynağı</span><b>Sahibinden.com ilanları (Fizbot üzerinden), ofis kapanış kayıtları</b></div>
${v.warnings.length ? `<div class="warn">${v.warnings.map(esc).join(' · ')}</div>` : ''}

<div class="disc"><b>Bu belge bir pazarlama analizidir.</b> Sermaye Piyasası Kurulu lisanslı bir değerleme raporu değildir; kamuya açık ilan verileri, ofis kapanış kayıtları ve TCMB endeksleriyle, ${esc(brand)} danışmanının mesleki görüşü olarak hazırlanmıştır. Nihai satış fiyatı piyasa koşullarına, pazarlığa ve mülkün yerinde görülen durumuna göre değişir. Emsal ilanların mülk sahibi bilgileri raporda yer almaz; ilan fiyatları kaynak portallardan alınmıştır. Her ofis bağımsız olarak sahip olunur ve işletilir.</div>
<footer><span>${esc(brand)} · Keller Williams</span><span>${esc(r.agent_name || '')}${r.agent_email ? ' · ' + esc(r.agent_email) : ''}</span></footer>
</div></body></html>`;
}
