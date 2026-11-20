// Maliyet görünürlüğü — arama/kampanya/rapor maliyetleri (Vapi, LLM, STT, TTS,
// Anthropic, toplam $) SADECE admin'e gösterilir. Danışman ve ofis yöneticisi
// (manager) hesapları jeton bakiyesini görür ama dolar bazlı maliyeti görmez.
// Admin, /admin panelinde danışman bazlı maliyeti görür (bkz. reports.ts
// getTeamOverview) ve kendi hesabında tüm maliyet alanlarını görmeye devam eder.
//
// Uygulama: auth.ts'teki requireUserAuth/requireManager, admin olmayan oturumlarda
// res.json'u sarmalayıp yanıt gövdesinden maliyet alanlarını siler; SSE yayını
// (server.ts broadcast) ve CSV dışa aktarımı (calls.ts exportCSV) aynı kuralı
// kendi yolundan uygular. Böylece arayüz gizlese de API üzerinden sızmaz.

import type { UserRole } from './users';

export function canSeeCosts(role: UserRole | string | undefined | null): boolean {
  return role === 'admin';
}

// Yanıt gövdelerinde maliyet taşıyan alan adları. 'cost' tekil alanı senaryo/kaynak
// performans satırlarında ve costTrend noktalarında kullanılır; jeton/TL alanları
// (balanceTry, amount, CALL_MINUTE_RATE_TRY) bu listede DEĞİL — onlar kalır.
const COST_KEYS = new Set(['costs', 'cost', 'totalCost', 'costTrend', 'elevenLabsCostPer1k']);

export function stripCostFields<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(v => stripCostFields(v)) as unknown as T;
  // Buffer/Date gibi düz-olmayan nesnelere dokunma (CSV gövdesi res.send ile gider,
  // buraya düşmez; yine de güvenli olsun).
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (COST_KEYS.has(k)) continue;
    out[k] = stripCostFields(v);
  }
  return out as T;
}
