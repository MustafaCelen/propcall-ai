// KRB raporu — kaydetme (krb_reports: girdiler + sonuç dondurulur, paylaşım token'ı) ve HTML şablon.
// PDF: şablon yazdırmaya uygun (print CSS); puppeteer ile sunucu tarafı PDF bir sonraki adım.
// Rapor "danışman görüşü / pazarlama analizi"dir, SPK değerleme raporu değildir — şablon bunu yazar.
import crypto from 'crypto';
import pool from '../db';
import type { Valuation } from './engine';

export interface SavedReport {
  id: string; subject_id: string; user_id: string; version: number; inputs: any; result: any;
  share_token: string | null; share_expires_at: Date | null; created_at: Date;
}

export async function saveReport(userId: string, subject: any, inputs: Record<string, unknown>, result: Valuation, comparables: any[]): Promise<SavedReport> {
  const id = 'rep_' + crypto.randomBytes(6).toString('hex');
  const token = crypto.randomBytes(16).toString('base64url');
  const { rows: v } = await pool.query(`SELECT COALESCE(MAX(version),0)+1 AS v FROM krb_reports WHERE subject_id=$1`, [subject.id]);
  const snapshot = { subject, comparables: comparables.map(c => ({ ...c, raw: undefined })) };
  const { rows } = await pool.query(
    `INSERT INTO krb_reports (id, subject_id, user_id, version, inputs, result, share_token, share_expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() + INTERVAL '90 days') RETURNING *`,
    [id, subject.id, userId, v[0].v, JSON.stringify({ ...inputs, snapshot }), JSON.stringify(result), token]);
  return rows[0];
}

export async function getReport(userId: string, id: string): Promise<SavedReport | null> {
  const { rows } = await pool.query(`SELECT * FROM krb_reports WHERE id=$1 AND user_id=$2`, [id, userId]);
  return rows[0] ?? null;
}

export async function listReports(userId: string, subjectId?: string) {
  const { rows } = await pool.query(
    `SELECT r.id, r.subject_id, r.version, r.created_at, r.share_token, r.viewed_count, (r.result->>'valueWithPremium')::numeric AS value, r.result->>'confidence' AS confidence, s.title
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

// ─── HTML şablon ─────────────────────────────────────────────────────────────
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const tl = (n: unknown) => (n == null ? '—' : Number(n).toLocaleString('tr-TR') + ' ₺');
const num = (n: unknown) => (n == null ? '—' : Number(n).toLocaleString('tr-TR'));
const pct = (x: number | null | undefined) => (x == null ? '—' : (x > 0 ? '+' : '') + Math.round(x * 100) + '%');
const KIND: Record<string, string> = { active: 'Aktif ilan', passive: 'Yayından kalkmış', sold: 'Gerçekleşen satış' };
const SIG: Record<string, string> = { passive_fast: 'hızlı kapandı', passive: 'pasif', passive_stale: 'uzun süre kaldı', active: 'aktif', active_slow: 'yavaş', active_stale: 'yorgun ilan', sold: 'satış' };

export function renderReportHtml(r: SavedReport & { agent_name?: string | null; agent_email?: string | null }, opts: { brand?: string } = {}): string {
  const v: Valuation = r.result; const inp = r.inputs; const s = inp.snapshot?.subject || {}; const comps: any[] = inp.snapshot?.comparables || [];
  const byId = Object.fromEntries(comps.map(c => [c.id, c]));
  const selected = v.comps.filter(c => c.selected);
  // Kullanılmayanlar: rapor 9 sayfaya çıkmasın diye benzerlik puanına göre en yakın 12'si listelenir, gerisi sayı olarak.
  const excludedAll = v.comps.filter(c => !c.selected).sort((a, b) => b.score.total - a.score.total);
  const excluded = excludedAll.slice(0, 12);
  const excludedMore = excludedAll.length - excluded.length;
  const brand = opts.brand || 'Platin Karma';
  const date = new Date(r.created_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  const row = (e: any) => { const c = byId[e.id] || {}; return `<tr>
    <td>${KIND[e.kind] || e.kind}<div class="sub">${esc(SIG[e.signal.cls] || '')} · ${esc(c.mahalle || '')}</div></td>
    <td class="n">${num(c.net_m2)} / ${num(c.brut_m2)}</td><td>${esc(c.oda || '')}</td><td>${esc(c.kat || '')}${c.toplam_kat ? '/' + c.toplam_kat : ''}</td><td class="n">${c.bina_yasi ?? '—'}</td>
    <td class="n">${tl(c.price)}</td><td class="n">${num(e.tlM2)}</td>
    <td class="n"><b>${num(e.adjustedTlM2)}</b><div class="sub">${e.adjustments.map((a: any) => `${esc(a.name)} ${pct(a.pct)}`).join(', ') || 'düzeltme yok'}</div></td>
    <td class="n">${(c.price_date || '').slice(0, 10)}</td><td class="n">${c.days_on_market ?? '—'}</td><td class="n">${num(c.distance_m)} m</td><td class="n">${e.score.total}</td>
  </tr>`; };
  return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KRB Raporu — ${esc(s.title || s.mahalle || '')}</title>
<style>
  :root{--ink:#1a1a1a;--mute:#6b7280;--line:#e5e7eb;--brand:#0f6b4f;--soft:#f3f6f4}
  *{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,Segoe UI,Arial,sans-serif;color:var(--ink);background:#fff;font-size:13px;line-height:1.45}
  .page{max-width:1000px;margin:0 auto;padding:36px 40px}
  header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid var(--brand);padding-bottom:14px;margin-bottom:22px}
  .brand{font-size:20px;font-weight:800;color:var(--brand);letter-spacing:-.02em}.brand small{display:block;font-size:12px;color:var(--mute);font-weight:500}
  h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:26px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--line)}
  .meta{color:var(--mute);font-size:12px;text-align:right}
  .hero{display:grid;grid-template-columns:1.2fr 1fr;gap:18px;margin:18px 0}
  .box{background:var(--soft);border-radius:12px;padding:16px 18px}.box .lbl{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--mute)}
  .big{font-size:30px;font-weight:800;letter-spacing:-.02em;margin:2px 0}.range{color:var(--mute)}
  .kv{display:grid;grid-template-columns:1fr auto;gap:4px 14px;font-size:13px}.kv b{font-variant-numeric:tabular-nums}
  .conf{display:inline-block;padding:2px 9px;border-radius:999px;font-weight:700;font-size:12px}.A{background:#e5f7ea;color:#15803d}.B{background:#fff4e5;color:#9a5b00}.C{background:#fdecec;color:#9b1c1c}
  table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;font-size:10.5px;letter-spacing:.05em;text-transform:uppercase;color:var(--mute);padding:6px 6px;border-bottom:1px solid var(--line)}
  td{padding:7px 6px;border-bottom:1px solid var(--line);vertical-align:top}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.sub{font-size:11px;color:var(--mute)}
  .note{font-size:12px;color:var(--mute)}.warn{background:#fff4e5;color:#9a5b00;border-radius:8px;padding:8px 10px;font-size:12px;margin:8px 0}
  .disc{margin-top:30px;padding-top:12px;border-top:1px solid var(--line);font-size:11px;color:var(--mute)}
  .list{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.list .box{padding:12px}.list .big{font-size:20px}
  @media print{.page{padding:0}.noprint{display:none}body{font-size:12px}}
  .toolbar{position:sticky;top:0;background:#fff;border-bottom:1px solid var(--line);padding:8px 40px;display:flex;gap:8px;justify-content:flex-end}
  .btn{background:var(--brand);color:#fff;border:none;border-radius:8px;padding:8px 14px;font-weight:600;cursor:pointer}
</style></head><body>
<div class="toolbar noprint"><button class="btn" onclick="window.print()">Yazdır / PDF</button></div>
<div class="page">
<header><div class="brand">${esc(brand)}<small>Karşılaştırmalı Rayiç Bedel (KRB) Raporu</small></div>
  <div class="meta">${esc(date)}<br>Hazırlayan: ${esc(r.agent_name || r.agent_email || '')}<br>Rapor no: ${esc(r.id)} · v${r.version}</div></header>

<h1>${esc(s.title || 'Konu mülk')}</h1>
<div class="note">${esc([s.adres, s.mahalle, s.ilce].filter(Boolean).join(', '))}</div>

<div class="hero">
  <div class="box"><div class="lbl">Olası satış değeri${v.premiumPct ? ` (şerefiye ${pct(v.premiumPct)} dahil)` : ''}</div>
    <div class="big">${tl(v.valueWithPremium)}</div>
    <div class="range">Aralık ${tl(v.lowWithPremium)} – ${tl(v.highWithPremium)} · ${num(v.medianTlM2)} ₺/m² × ${num(s.net_m2)} m² net</div>
    <div style="margin-top:10px"><span class="conf ${v.confidence}">Güven ${v.confidence}</span> <span class="note">${esc(v.confidenceNotes.join(' · '))}</span></div>
    ${inp.premiumNote ? `<div class="note" style="margin-top:8px">Şerefiye gerekçesi: ${esc(inp.premiumNote)}</div>` : ''}
  </div>
  <div class="box"><div class="lbl">Konu mülk</div>
    <div class="kv"><span>Net / brüt m²</span><b>${num(s.net_m2)} / ${num(s.brut_m2)}</b><span>Oda</span><b>${esc(s.oda || '—')}</b><span>Kat</span><b>${esc(s.kat || '—')}${s.toplam_kat ? ' / ' + s.toplam_kat : ''}</b>
    <span>Bina yaşı</span><b>${s.bina_yasi ?? '—'}</b><span>Cephe</span><b>${esc(s.cephe || '—')}</b><span>Asansör / otopark / site</span><b>${[s.asansor, s.otopark, s.site].map(x => x == null ? '?' : x ? 'var' : 'yok').join(' / ')}</b>
    <span>Durum</span><b>${esc(s.durum || '—')}</b></div></div>
</div>

<h2>Liste fiyatı önerisi</h2>
${v.listPrice ? `<div class="list">
  <div class="box"><div class="lbl">Hızlı satış</div><div class="big">${tl(v.listPrice.fast)}</div><div class="note">Yoğun ilgi, kısa sürede kapanış</div></div>
  <div class="box"><div class="lbl">Piyasa</div><div class="big">${tl(v.listPrice.market)}</div><div class="note">Pazarlık payı bırakılmış standart konum</div></div>
  <div class="box"><div class="lbl">İddialı</div><div class="big">${tl(v.listPrice.ambitious)}</div><div class="note">Uzayan süre ve "yorgun ilan" riski</div></div>
</div>` : '<div class="note">Yeterli emsal olmadığı için liste önerisi üretilmedi.</div>'}
<p class="note">Doğru fiyatla çıkan ilanlar ilk 2–3 haftada en yüksek ilgiyi görür; piyasanın üstünde çıkan ilan bu pencereyi kaçırır ve sonradan yapılan indirimler alıcı gözünde "sorunlu mülk" algısı yaratır.</p>

<h2>Değerlemede kullanılan emsaller (${selected.length})</h2>
<table><thead><tr><th>Emsal</th><th class="n">Net / brüt m²</th><th>Oda</th><th>Kat</th><th class="n">Yaş</th><th class="n">Fiyat</th><th class="n">₺/m²</th><th class="n">Düzeltilmiş ₺/m²</th><th class="n">Tarih</th><th class="n">Gün</th><th class="n">Mesafe</th><th class="n">Benzerlik</th></tr></thead>
<tbody>${selected.map(row).join('')}</tbody></table>
<p class="note">Düzeltmeler emsale uygulanır: tarih (TCMB İstanbul Konut Fiyat Endeksi ile bugüne taşıma), pazarlık payı (ilan fiyatı → beklenen satış), nitelik farkları (kat, asansör, otopark, site, bina yaşı). Ağırlık = yayında kalma süresi/fiyat sinyali × benzerlik puanı; değer, düzeltilmiş ₺/m² değerlerinin ağırlıklı medyanıdır.</p>

${excluded.length ? `<h2>İncelenen ama kullanılmayan emsaller (${excludedAll.length}${excludedMore ? `, en benzer ${excluded.length} tanesi listelendi` : ''})</h2>
<table><thead><tr><th>Emsal</th><th class="n">Net / brüt m²</th><th>Oda</th><th>Kat</th><th class="n">Yaş</th><th class="n">Fiyat</th><th class="n">₺/m²</th><th class="n">Düzeltilmiş ₺/m²</th><th class="n">Tarih</th><th class="n">Gün</th><th class="n">Mesafe</th><th class="n">Benzerlik</th></tr></thead>
<tbody>${excluded.map(e => row(e).replace('<tr>', `<tr style="opacity:.75">`).replace('<div class="sub">', `<div class="sub">${e.outlier ? (e.outlier === 'low' ? 'aykırı (çok düşük) · ' : e.outlier === 'high' ? 'aykırı (çok yüksek) · ' : 'veri hatası · ') : ''}`)).join('')}</tbody></table>` : ''}

<h2>Çapraz kontroller</h2>
<div class="kv">${v.crossChecks.map(c => `<span>${esc(c.name)}</span><b>${num(c.tlM2 && Math.round(c.tlM2))} ₺/m² ${c.diffPct != null ? `(fark ${c.diffPct > 0 ? '+' : ''}${c.diffPct}%)` : ''}</b>`).join('')}
<span>Tarih düzeltmesi kaynağı</span><b>TCMB Konut Fiyat Endeksi (İstanbul, TR10)</b></div>
${v.warnings.length ? `<div class="warn">${v.warnings.map(esc).join(' · ')}</div>` : ''}

<div class="disc"><b>Bu belge bir pazarlama analizidir.</b> Sermaye Piyasası Kurulu lisanslı bir değerleme raporu değildir; kamuya açık ilan verileri, ofis kapanış kayıtları ve TCMB endeksleriyle, ${esc(brand)} danışmanının mesleki görüşü olarak hazırlanmıştır. Nihai satış fiyatı piyasa koşullarına, pazarlığa ve mülkün yerinde görülen durumuna göre değişir. Emsal ilanların mülk sahibi bilgileri raporda yer almaz; ilan fiyatları kaynak portallardan alınmıştır.</div>
</div></body></html>`;
}
