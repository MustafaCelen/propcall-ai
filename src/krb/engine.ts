// KRB değerleme motoru — SAF fonksiyonlar (DB/HTTP yok): aykırı ayıklama, sinyal sınıfı (yayında
// kalma süresi × fiyat konumu), benzerlik puanı, düzeltmeler (tarih/tür/nitelik), ağırlıklı medyan,
// aralık, güven. Tasarım: docs/KRB_FAZ1_TEKNIK_TASARIM.md §4 + Mustafa'nın 2026-11-25 kararları.
// Tüm eşikler PARAMS'ta; rapor girdilerine dondurulur, sonradan kalibre edilir.
import { LatLng, haversineMeters } from './geo';

export interface EngineComparable {
  id: string;
  kind: 'active' | 'passive' | 'sold';
  lat: number | null; lng: number | null;
  mahalle?: string | null;
  net_m2: number | null; brut_m2: number | null;
  oda: string | null; kat: string | null; toplam_kat: number | null; bina_yasi: number | null;
  asansor: boolean | null; otopark: boolean | null; site: boolean | null;
  price: number; first_price?: number | null;
  price_date: string;                // ISO (YYYY-MM-DD…)
  days_on_market?: number | null;
  fz_pricing_ratio_pct?: number | null;   // Fizbot: +0.34 = benzerlerinden %34 pahalı
  fz_price_change_pct?: number | null;    // ilk fiyata göre değişim (negatif = indirim)
}

export interface EngineSubject {
  lat: number; lng: number; net_m2: number; mahalle?: string | null;
  oda?: string | null; kat?: string | null; toplam_kat?: number | null; bina_yasi?: number | null;
  asansor?: boolean | null; otopark?: boolean | null; site?: boolean | null; cephe?: string | null;
}

export interface IndexSeries { [period: string]: number }   // 'YYYY-MM' → endeks değeri

export interface EngineParams {
  m2BrutToNet: number;             // brüt→net oranı (net yoksa)
  outlierLowPct: number;           // medyanın altı eşiği (0.35 → medyanın %35 altı aykırı)
  outlierHighPct: number;          // medyanın üstü eşiği
  sanity: { minTlM2: number; maxTlM2: number; minPrice: number; minM2: number };
  negotiationPct: number;          // aktif ilan pazarlık payı (0.08)
  passiveNegotiationFactor: number; // pasif ilanda pazarlık payının oranı (0.5 → %4)
  rangeQuantile: number;           // aralık yüzdeliği (0.25 → 25/75)
  minRangeHalfWidthPct: number;    // aralık en az ± bu oran (0.06)
  domFastDays: number;             // hızlı kapanmış pasif (45)
  domSlowDays: number;             // yorgun ilan (180)
  nearMedianPct: number;           // "medyana yakın" bandı (0.05)
  score: { distance: number; m2: number; date: number; age: number; floor: number; rooms: number; kind: number; mahalle: number };
  distFullM: number;               // bu mesafeye kadar tam mesafe puanı (m)
  distZeroM: number;               // bu mesafeden sonra 0 mesafe puanı (m)
  weightPower: number;             // ağırlık = (sinyal × puan)^weightPower — 2: en benzer emsaller baskın
  selection: { min: number; max: number; threshold: number; minPassiveOrSold: number; by: 'weight' | 'score' };
  feature: { // emsale uygulanan nitelik düzeltmeleri (oran): emsal konudan "iyi" ise fiyatı düşürülür
    asansor: number; otopark: number; site: number; ageBandPct: number; floorGround: number; floorTop: number;
  };
  maxCompAgeMonths: number;
}

export const DEFAULT_PARAMS: EngineParams = {
  m2BrutToNet: 0.85,
  outlierLowPct: 0.35, outlierHighPct: 0.50,
  sanity: { minTlM2: 10_000, maxTlM2: 2_000_000, minPrice: 500_000, minM2: 15 },
  // Faz 0 kalibrasyonu (2026-11-25, 10 gerçek kapanış): mahalle kriteri 15, pasif ilanda tam pazarlık payı,
  // aralık 20/80 + en az ±%8 → MAPE %26,0 → %22,8, yanlılık +%13 → +%6,6, aralık isabeti 2/10 → 5/10.
  // Formül araması (2026-11-25, 17 kapanış, ~4000 formül, LOO; docs/KRB_FAZ0_SONUCLAR.md §Formül araması):
  // ilan→satış kesintisi %14, mesafe 100/400 m, ağırlık^2, seçim benzerlik puanına göre, m² ağırlığı 30
  // → ±%8 isabet 1/17 → 6/17, MAPE %26,6 → %19,7 (girdisi hatalı c10/c16 hariç %18,7 → %13,2).
  negotiationPct: 0.14, passiveNegotiationFactor: 1.0,
  rangeQuantile: 0.20, minRangeHalfWidthPct: 0.08,
  domFastDays: 45, domSlowDays: 180, nearMedianPct: 0.05,
  score: { distance: 25, m2: 30, date: 20, age: 10, floor: 10, rooms: 10, kind: 5, mahalle: 15 },
  distFullM: 100, distZeroM: 400, weightPower: 2,
  selection: { min: 3, max: 8, threshold: 60, minPassiveOrSold: 3, by: 'score' },
  feature: { asansor: 0.03, otopark: 0.03, site: 0.05, ageBandPct: 0.02, floorGround: 0.05, floorTop: 0.02 },
  maxCompAgeMonths: 12,
};

// ─── Yardımcılar ─────────────────────────────────────────────────────────────
export const usableM2 = (c: { net_m2: number | null; brut_m2: number | null }, p = DEFAULT_PARAMS): number | null =>
  c.net_m2 ?? (c.brut_m2 ? Math.round(c.brut_m2 * p.m2BrutToNet) : null);

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// Ağırlıklı yüzdelik (0–1), doğrusal ara değerli: her değer kümülatif ağırlığın orta noktasına
// yerleştirilir (p_k = (C_k − w_k/2)/W), q bu noktalar arasında enterpole edilir. İki eşit ağırlıklı
// değerin medyanı ortalamalarıdır; tek değer kendisidir.
export function weightedQuantile(items: Array<{ v: number; w: number }>, q: number): number | null {
  const a = items.filter(i => i.w > 0).sort((x, y) => x.v - y.v);
  if (!a.length) return null;
  if (a.length === 1) return a[0].v;
  const total = a.reduce((s, i) => s + i.w, 0);
  let acc = 0;
  const pts = a.map(i => { const p = (acc + i.w / 2) / total; acc += i.w; return { p, v: i.v }; });
  if (q <= pts[0].p) return pts[0].v;
  for (let k = 1; k < pts.length; k++) {
    if (q <= pts[k].p) { const t = (q - pts[k - 1].p) / (pts[k].p - pts[k - 1].p); return pts[k - 1].v + t * (pts[k].v - pts[k - 1].v); }
  }
  return pts[pts.length - 1].v;
}

const monthKey = (d: string | Date) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 7);
const monthsBetween = (from: string, to: Date) => {
  const [y, m] = from.slice(0, 7).split('-').map(Number);
  return (to.getFullYear() - y) * 12 + (to.getMonth() + 1 - m);
};

// Endekste ilgili ay yoksa en yakın önceki aya düş (seri gecikmeli yayımlanır).
export function indexAt(series: IndexSeries | null | undefined, period: string): number | null {
  if (!series) return null;
  if (series[period] != null) return series[period];
  const keys = Object.keys(series).sort();
  let best: string | null = null;
  for (const k of keys) { if (k <= period) best = k; else break; }
  return best ? series[best] : null;
}

// Kat sınıfı: 'bahçe'/'giriş'/'zemin'/0 → ground; 'çatı'/dubleks ya da kat==toplam → top; sayı → mid; bilinmiyor → null
export function floorClass(kat: string | null | undefined, toplam: number | null | undefined): 'ground' | 'mid' | 'top' | null {
  if (kat == null || kat === '') return null;
  const k = String(kat).toLocaleLowerCase('tr');
  if (/bahçe|bahce|giriş|giris|zemin|yüksek giriş|^-?[01]$/.test(k)) return 'ground';
  if (/çatı|cati|dubleks|teras/.test(k)) return 'top';
  const n = Number(k.replace(/[^0-9-]/g, ''));
  if (Number.isFinite(n) && toplam && n >= toplam) return 'top';
  return Number.isFinite(n) ? 'mid' : null;
}

const roomCount = (oda: string | null | undefined): number | null => {
  const m = oda && String(oda).match(/(\d+(?:[.,]5)?)\s*\+\s*(\d+)/);
  return m ? Number(m[1].replace(',', '.')) + Number(m[2]) : null;
};
const ageBand = (y: number | null | undefined): number | null => (y == null ? null : y <= 5 ? 0 : y <= 15 ? 1 : y <= 30 ? 2 : 3);

// ─── 1. Aykırı ayıklama ──────────────────────────────────────────────────────
export type OutlierFlag = null | 'low' | 'high' | 'sanity';

export function flagOutliers(comps: EngineComparable[], p = DEFAULT_PARAMS): Map<string, OutlierFlag> {
  const flags = new Map<string, OutlierFlag>();
  const tl: number[] = [];
  const tlOf = new Map<string, number>();
  for (const c of comps) {
    const m2 = usableM2(c, p);
    const v = m2 ? c.price / m2 : null;
    if (!m2 || !v || m2 < p.sanity.minM2 || c.price < p.sanity.minPrice || v < p.sanity.minTlM2 || v > p.sanity.maxTlM2) { flags.set(c.id, 'sanity'); continue; }
    tlOf.set(c.id, v); tl.push(v);
  }
  const med = median(tl);
  for (const [id, v] of tlOf) {
    if (med == null || tl.length < 4) { flags.set(id, null); continue; }  // 4'ten az veriyle medyan güvenilmez: aykırı aranmaz
    flags.set(id, v < med * (1 - p.outlierLowPct) ? 'low' : v > med * (1 + p.outlierHighPct) ? 'high' : null);
  }
  return flags;
}

// ─── 2. Sinyal sınıfı: yayında kalma süresi × fiyat konumu ──────────────────
export interface Signal { cls: string; weight: number; note: string }

export function classifySignal(c: EngineComparable, medianTlM2: number | null, p = DEFAULT_PARAMS): Signal {
  if (c.kind === 'sold') return { cls: 'sold', weight: 1.0, note: 'Gerçekleşen satış' };
  const m2 = usableM2(c, p);
  const tl = m2 ? c.price / m2 : null;
  const pos = tl != null && medianTlM2 ? (tl - medianTlM2) / medianTlM2 : 0;     // + pahalı
  const above = pos > p.nearMedianPct;
  const dom = c.days_on_market ?? null;
  let s: Signal;
  if (c.kind === 'passive') {
    if (dom != null && dom <= p.domFastDays && !above) s = { cls: 'passive_fast', weight: 1.0, note: `${dom} günde yayından kalktı, fiyatı piyasanın altında/yakın: büyük olasılıkla satıldı` };
    else if (dom != null && dom > p.domSlowDays && above) s = { cls: 'passive_stale', weight: 0.4, note: `${dom} gün yayında kaldı, fiyatı yüksek: satılamayıp çekilmiş olabilir` };
    else s = { cls: 'passive', weight: 0.8, note: dom != null ? `${dom} gün sonra yayından kalktı` : 'Yayından kalkmış' };
  } else {
    if (dom != null && dom > p.domSlowDays) s = { cls: 'active_stale', weight: 0.2, note: `${dom} gündür satılmadı: piyasanın kabul etmediği fiyat` };
    else if (dom != null && dom > 60 && above) s = { cls: 'active_slow', weight: 0.4, note: `${dom} gündür yayında ve fiyatı yüksek` };
    else s = { cls: 'active', weight: 0.6, note: dom != null ? `${dom} gündür yayında` : 'Aktif ilan' };
  }
  // Fizbot ikinci kanıt: "pahalı" + uzun süre → bir kademe düşür; indirim yapılmış pasif → bir kademe yükselt
  if (c.fz_pricing_ratio_pct != null && c.fz_pricing_ratio_pct > 0.10 && dom != null && dom > 60) { s = { ...s, weight: Math.max(0.1, s.weight - 0.2), note: s.note + '; Fizbot: benzerlerinden pahalı' }; }
  if (c.kind === 'passive' && c.fz_price_change_pct != null && c.fz_price_change_pct < -0.03) { s = { ...s, weight: Math.min(1.0, s.weight + 0.1), note: s.note + '; fiyat indirilmiş (talebe yaklaşmış)' }; }
  return s;
}

// ─── 3. Benzerlik puanı ──────────────────────────────────────────────────────
export interface ScoreBreakdown { total: number; parts: Record<string, number> }

export function similarity(sub: EngineSubject, c: EngineComparable, now: Date, p = DEFAULT_PARAMS): ScoreBreakdown {
  const w = p.score; const parts: Record<string, number> = {};
  const lin = (x: number, full: number, zero: number) => x <= full ? 1 : x >= zero ? 0 : 1 - (x - full) / (zero - full);
  const dist = c.lat != null && c.lng != null ? haversineMeters({ lat: sub.lat, lng: sub.lng }, { lat: c.lat, lng: c.lng }) : 1000;
  parts.distance = w.distance * lin(dist, p.distFullM, p.distZeroM);
  const m2 = usableM2(c, p);
  parts.m2 = m2 ? w.m2 * lin(Math.abs(m2 - sub.net_m2) / sub.net_m2, 0.05, 0.20) : w.m2 * 0.3;
  const age = Math.max(0, monthsBetween(c.price_date, now));
  parts.date = w.date * lin(age, 3, 12);
  parts.age = sub.bina_yasi == null || c.bina_yasi == null ? w.age * 0.7 : w.age * lin(Math.abs(sub.bina_yasi - c.bina_yasi), 3, 15);
  const fs = floorClass(sub.kat, sub.toplam_kat), fc = floorClass(c.kat, c.toplam_kat);
  parts.floor = fs == null || fc == null ? w.floor * 0.7 : w.floor * (fs === fc ? 1 : 0.3);
  const rs = roomCount(sub.oda), rc = roomCount(c.oda);
  parts.rooms = rs == null || rc == null ? w.rooms * 0.7 : w.rooms * (rs === rc ? 1 : Math.abs(rs - rc) <= 1 ? 0.5 : 0);
  parts.kind = w.kind * (c.kind === 'sold' ? 1 : c.kind === 'passive' ? 0.8 : 0.4);
  // Mahalle: aynı mahalle tam, farklı 0, biri bilinmiyorsa nötr (0.6). 600 m daire komşu mahalleye taşınca fiyat seviyesi kayıyor (Faz 0 c03).
  if (w.mahalle) {
    const norm = (m: string | null | undefined) => (m || '').toLocaleLowerCase('tr').replace(/\s*mah(allesi|\.)?\s*$/i, '').trim();
    const sm = norm(sub.mahalle), cm = norm(c.mahalle);
    parts.mahalle = w.mahalle * (!sm || !cm ? 0.6 : sm === cm ? 1 : 0);
  }
  const maxTotal = Object.values(w).reduce((s, v) => s + v, 0);
  const total = (Object.values(parts).reduce((s, v) => s + v, 0) / maxTotal) * 100;   // ağırlık toplamı 100 olmasa da 0–100 ölçeği
  return { total: Math.round(total), parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 10) / 10])) };
}

// ─── 4. Düzeltmeler ──────────────────────────────────────────────────────────
export interface Adjustment { name: string; pct: number; note: string }

export function adjustments(sub: EngineSubject, c: EngineComparable, index: IndexSeries | null, now: Date, p = DEFAULT_PARAMS): { adjusted: number; adjustedTlM2: number | null; list: Adjustment[]; warnings: string[] } {
  const list: Adjustment[] = []; const warnings: string[] = [];
  // Tarih: endeks[bugün] / endeks[emsal tarihi]
  const iNow = indexAt(index, monthKey(now)), iThen = indexAt(index, monthKey(c.price_date));
  if (iNow && iThen && iThen > 0) {
    const pct = iNow / iThen - 1;
    if (Math.abs(pct) > 0.001) list.push({ name: 'Tarih (KFE)', pct, note: `${monthKey(c.price_date)} → ${monthKey(now)} endeks ${iThen.toFixed(1)}→${iNow.toFixed(1)}` });
  } else if (c.kind !== 'sold' || monthsBetween(c.price_date, now) > 1) warnings.push('Endeks verisi yok, tarih düzeltmesi yapılamadı');
  // Tür: ilan fiyatı → beklenen satış
  if (c.kind === 'active') list.push({ name: 'Pazarlık payı (aktif ilan)', pct: -p.negotiationPct, note: 'İlan fiyatı, beklenen satış fiyatına çekildi' });
  if (c.kind === 'passive') list.push({ name: 'Pazarlık payı (pasif ilan)', pct: -p.negotiationPct * p.passiveNegotiationFactor, note: 'Son ilan fiyatı; satış fiyatı bilinmiyor' });
  // Nitelik: emsal konudan İYİ ise fiyatı düşür (negatif), KÖTÜ ise yükselt
  const f = p.feature;
  const diff = (name: string, s: boolean | null | undefined, cc: boolean | null | undefined, pct: number) => {
    if (s == null || cc == null || s === cc) return;
    list.push({ name, pct: cc ? -pct : pct, note: cc ? `Emsalde var, konu mülkte yok` : `Konu mülkte var, emsalde yok` });
  };
  diff('Asansör', sub.asansor, c.asansor, f.asansor);
  diff('Otopark', sub.otopark, c.otopark, f.otopark);
  diff('Site içi', sub.site, c.site, f.site);
  const as = ageBand(sub.bina_yasi), ac = ageBand(c.bina_yasi);
  if (as != null && ac != null && as !== ac) list.push({ name: 'Bina yaşı', pct: (ac - as) * f.ageBandPct, note: `Emsal ${c.bina_yasi} yaş, konu ${sub.bina_yasi} yaş` });
  const fs = floorClass(sub.kat, sub.toplam_kat), fc = floorClass(c.kat, c.toplam_kat);
  if (fs && fc && fs !== fc) {
    const val = (k: string) => (k === 'ground' ? -f.floorGround : k === 'top' ? -f.floorTop : 0);
    const pct = val(fs) - val(fc);  // konu zemin, emsal ara → konu daha düşük değerli → emsal fiyatı aşağı
    if (pct) list.push({ name: 'Kat konumu', pct, note: `Emsal ${fc === 'ground' ? 'giriş/bahçe' : fc === 'top' ? 'en üst' : 'ara kat'}, konu ${fs === 'ground' ? 'giriş/bahçe' : fs === 'top' ? 'en üst' : 'ara kat'}` });
  }
  const factor = list.reduce((m, a) => m * (1 + a.pct), 1);
  const adjusted = Math.round(c.price * factor);
  const m2 = usableM2(c, p);
  return { adjusted, adjustedTlM2: m2 ? Math.round(adjusted / m2) : null, list, warnings };
}

// ─── 5–6. Değerleme ──────────────────────────────────────────────────────────
export interface EvaluatedComp {
  id: string; kind: EngineComparable['kind']; tlM2: number | null; outlier: OutlierFlag; signal: Signal; score: ScoreBreakdown;
  adjusted: number; adjustedTlM2: number | null; adjustments: Adjustment[]; weight: number; autoSelected: boolean; selected: boolean; warnings: string[];
}
export interface Valuation {
  comps: EvaluatedComp[];
  selectedCount: number; passiveOrSoldCount: number;
  medianTlM2: number | null; lowTlM2: number | null; highTlM2: number | null;
  value: number | null; low: number | null; high: number | null;
  premiumPct: number; valueWithPremium: number | null; lowWithPremium: number | null; highWithPremium: number | null;
  listPrice: { fast: number; market: number; ambitious: number } | null;
  confidence: 'A' | 'B' | 'C'; confidenceNotes: string[];
  crossChecks: Array<{ name: string; tlM2: number | null; value: number | null; diffPct: number | null }>;
  warnings: string[]; params: EngineParams;
}

export interface ValuateOptions {
  selectedIds?: string[] | null;     // null → otomatik seçim
  premiumPct?: number;               // şerefiye ±
  index?: IndexSeries | null;
  now?: Date;
  params?: Partial<EngineParams>;
  crossRefs?: Array<{ name: string; tlM2: number | null }>;
}

export function valuate(sub: EngineSubject, comps: EngineComparable[], opts: ValuateOptions = {}): Valuation {
  const p: EngineParams = { ...DEFAULT_PARAMS, ...(opts.params || {}), score: { ...DEFAULT_PARAMS.score, ...(opts.params?.score || {}) }, selection: { ...DEFAULT_PARAMS.selection, ...(opts.params?.selection || {}) }, feature: { ...DEFAULT_PARAMS.feature, ...(opts.params?.feature || {}) }, sanity: { ...DEFAULT_PARAMS.sanity, ...(opts.params?.sanity || {}) } };
  const now = opts.now ?? new Date();
  const warnings: string[] = [];
  const fresh = comps.filter(c => monthsBetween(c.price_date, now) <= p.maxCompAgeMonths);
  if (fresh.length < comps.length) warnings.push(`${comps.length - fresh.length} emsal ${p.maxCompAgeMonths} aydan eski olduğu için dışlandı`);
  const flags = flagOutliers(fresh, p);
  const cleanTl = fresh.filter(c => !flags.get(c.id)).map(c => { const m2 = usableM2(c, p); return m2 ? c.price / m2 : null; }).filter((v): v is number => v != null);
  const rawMedian = median(cleanTl);

  const evaluated: EvaluatedComp[] = fresh.map(c => {
    const m2 = usableM2(c, p);
    const outlier = flags.get(c.id) ?? null;
    const signal = classifySignal(c, rawMedian, p);
    const score = similarity(sub, c, now, p);
    const adj = adjustments(sub, c, opts.index ?? null, now, p);
    const weight = Math.round(Math.pow(signal.weight * score.total / 100, p.weightPower) * 1000) / 1000;   // 0–1
    return { id: c.id, kind: c.kind, tlM2: m2 ? Math.round(c.price / m2) : null, outlier, signal, score, adjusted: adj.adjusted, adjustedTlM2: adj.adjustedTlM2,
             adjustments: adj.list, weight, autoSelected: false, selected: false, warnings: adj.warnings };
  });

  // Otomatik seçim: aykırı olmayan, eşiği geçen, ağırlığı en yüksek N; en az minPassiveOrSold pasif/satılmış
  const eligible = evaluated.filter(e => !e.outlier && e.adjustedTlM2 != null)
    .sort((a, b) => (p.selection.by === 'score' ? b.score.total - a.score.total : b.weight - a.weight) || b.weight - a.weight);
  const auto: EvaluatedComp[] = [];
  for (const e of eligible) { if (auto.length >= p.selection.max) break; if (e.score.total >= p.selection.threshold || auto.length < p.selection.min) auto.push(e); }
  const ps = auto.filter(e => e.kind !== 'active').length;
  if (ps < p.selection.minPassiveOrSold) for (const e of eligible) { if (auto.includes(e) || e.kind === 'active') continue; auto.push(e); if (auto.filter(x => x.kind !== 'active').length >= p.selection.minPassiveOrSold) break; }
  for (const e of auto) e.autoSelected = true;
  const chosen = opts.selectedIds ? new Set(opts.selectedIds) : new Set(auto.map(e => e.id));
  for (const e of evaluated) e.selected = chosen.has(e.id);

  const sel = evaluated.filter(e => e.selected && e.adjustedTlM2 != null);
  const items = sel.map(e => ({ v: e.adjustedTlM2 as number, w: Math.max(0.05, e.weight) }));
  const r0 = (v: number | null) => (v == null ? null : Math.round(v));
  const medianTlM2 = r0(weightedQuantile(items, 0.5));
  let lowTlM2 = r0(weightedQuantile(items, p.rangeQuantile)), highTlM2 = r0(weightedQuantile(items, 1 - p.rangeQuantile));
  if (medianTlM2 != null && p.minRangeHalfWidthPct > 0) {   // çok dar aralık: en az ± minRangeHalfWidthPct (Faz 0: 25/75 aralığı gerçek fiyatı 8'de 1 yakaladı)
    lowTlM2 = Math.min(lowTlM2 ?? medianTlM2, Math.round(medianTlM2 * (1 - p.minRangeHalfWidthPct)));
    highTlM2 = Math.max(highTlM2 ?? medianTlM2, Math.round(medianTlM2 * (1 + p.minRangeHalfWidthPct)));
  }
  const toVal = (tl: number | null) => (tl == null ? null : Math.round(tl * sub.net_m2));
  const premium = opts.premiumPct ?? 0;
  const withP = (v: number | null) => (v == null ? null : Math.round(v * (1 + premium)));
  const value = toVal(medianTlM2), low = toVal(lowTlM2), high = toVal(highTlM2);
  const vp = withP(value);

  // Güven
  const notes: string[] = [];
  const passiveOrSold = sel.filter(e => e.kind !== 'active').length;
  const spread = medianTlM2 && lowTlM2 != null && highTlM2 != null ? (highTlM2 - lowTlM2) / medianTlM2 : 1;
  const oldest = sel.length ? Math.max(...sel.map(e => monthsBetween(comps.find(c => c.id === e.id)!.price_date, now))) : 99;
  let pts = 0;
  if (sel.length >= 6) pts += 2; else if (sel.length >= 4) pts += 1; else notes.push('Emsal sayısı az');
  if (passiveOrSold >= 3) pts += 2; else if (passiveOrSold >= 1) pts += 1; else notes.push('Pasif/satılmış emsal yok, yalnızca ilan fiyatları');
  if (spread <= 0.15) pts += 2; else if (spread <= 0.30) pts += 1; else notes.push('Emsaller arasında yayılım yüksek');
  if (oldest <= 6) pts += 1; else notes.push('En eski emsal 6 aydan yaşlı');
  if (!opts.index) notes.push('Tarih düzeltmesi endeks olmadan yapıldı');
  const confidence: 'A' | 'B' | 'C' = pts >= 6 ? 'A' : pts >= 4 ? 'B' : 'C';
  if (sel.length < p.selection.min) warnings.push(`En az ${p.selection.min} emsal seçilmeli`);

  const crossChecks = (opts.crossRefs || []).map(r => ({ name: r.name, tlM2: r.tlM2, value: toVal(r.tlM2), diffPct: r.tlM2 && medianTlM2 ? Math.round(((medianTlM2 - r.tlM2) / r.tlM2) * 1000) / 10 : null }));
  for (const cc of crossChecks) if (cc.diffPct != null && Math.abs(cc.diffPct) > 15) warnings.push(`${cc.name} ile fark %${cc.diffPct}`);

  return {
    comps: evaluated, selectedCount: sel.length, passiveOrSoldCount: passiveOrSold,
    medianTlM2, lowTlM2, highTlM2,
    value, low, high, premiumPct: premium, valueWithPremium: vp, lowWithPremium: withP(low), highWithPremium: withP(high),
    listPrice: vp ? { fast: Math.round(vp * (1 + p.negotiationPct / 2)), market: Math.round(vp * (1 + p.negotiationPct)), ambitious: Math.round(vp * (1 + p.negotiationPct * 1.75)) } : null,
    confidence, confidenceNotes: notes, crossChecks, warnings, params: p,
  };
}
