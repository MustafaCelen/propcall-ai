// Pratik Yap — Kitapçık senaryoları ("İTİRAZLAR SCRİPTLERİ TEMMUZ 2026") ve değerlendirme tipleri.
// Tasarım: docs/PRATIK_SCRIPT_UYUM_DEGERLENDIRME.md §C.2–C.4. Senaryolar koddan gelir (scenarios.ts),
// değerlendirme sonuçları practice_evaluations tablosuna yazılır (schema.ts).

export type PracticeSection = 'dogru_fiyat' | 'hizmet_bedeli' | 'tek_yetki' | 'kapanis';
export const SECTION_LABEL: Record<PracticeSection, string> = {
  dogru_fiyat: 'Doğru Fiyat İtirazları', hizmet_bedeli: 'Hizmet Bedeli İtirazları', tek_yetki: 'Tek Yetki İtirazları', kapanis: 'Kapanış',
};
// Bölüm ağırlıkları (Mustafa onayı 2026-11-25): Hizmet Bedeli / Tek Yetki 1.2
export const SECTION_WEIGHT: Record<PracticeSection, number> = { dogru_fiyat: 1.0, hizmet_bedeli: 1.2, tek_yetki: 1.2, kapanis: 0.6 };

export interface RubricFact {
  /** Danışman turlarında aranan düzenli ifade (Türkçe, küçük harf, sayılar rakama normalize edilmiş metinde). */
  pattern: string;
  label: string;
  /** true: söylenmemesi adımı en fazla 1'e düşürür; false: söyledi ve yanlışsa kitap_disi_rakam yasağı. */
  strict: boolean;
}

export interface RubricStep {
  key: string;
  label: string;
  weight: number;
  required: boolean;
  /** Hakeme verilen işlev tanımı — kitabın cümlesi değil, ne yapması gerektiği. */
  intent: string;
  /** Kitaptan birebir alıntı (sonuç kartında gösterilir). */
  book_quote?: string;
  facts?: RubricFact[];
}

export interface RubricOrderRule { before: string; after: string; label: string }

export interface RubricForbidden {
  key: string;
  severity: 'critical' | 'major' | 'minor';
  label: string;
  intent?: string;
  /** Deterministik düzenli ifade (danışman turlarında). Varsa hakeme sorulmaz, kodda aranır. */
  pattern?: string;
}

export interface PracticeRubric {
  rubric_version: string;
  /** Personanın mutlaka söylemesi gereken itiraz cümleleri — oturum geçerliliği için fuzzy aranır. */
  objection_lines: string[];
  steps: RubricStep[];
  order_rules: RubricOrderRule[];
  forbidden: RubricForbidden[];
  pass_threshold: number;
}

export interface PracticeBriefing {
  kisi: string;
  mulk: string[];
  fiyat: string;
  durum: string;
  itirazlar: string[];
  hedef: string;
}

/** Pratiğin başlangıç noktası: 'giris' = danışman konuşmayı açar, itiraz konu geldiğinde gelir;
 *  'itiraz' = görüşme müşterinin hazır itiraz cümlesiyle açılır (Mustafa 2026-12-02: varsayılan). */
export type PracticeStart = 'giris' | 'itiraz';

/** Persona kurgusu — prompt metni persona(spec, start) ile iki başlangıç modunda üretilir (scenarios.ts). */
export interface PersonaSpec {
  isim: string;
  yas: number;
  semt: string;
  cinsiyetHitap: 'Bey' | 'Hanım';
  mulk: string;
  fiyatBeklenti: string;
  danismanOnerisi: string;
  arkaPlan: string;
  /** Danışmanın masaya getirmesi beklenen konu (itirazı tetikleyen an). */
  konu: string;
  /** Danışman konuyu açmazsa personanın kendi açılış cümlesi. */
  acilis: string;
  itirazlar: string[];
  iknaKosulu: string;
  tuzak: string;
  ekHedefler?: string[];
}

export interface PracticeScenario {
  id: string;             // 'k-3.2-sure'
  book_ref: string;       // '3.2'
  section: PracticeSection;
  title: string;          // 'Sözleşme Süresi ve Uzatma Süresi'
  /** Müşterinin söyleyeceği ana itiraz cümlesi (kart üzerinde gösterilir). */
  objection: string;
  gender: 'kadin' | 'erkek';
  /** İtiraz senaryoları: persona kurgusu; prompt personaPromptFor() ile üretilir. */
  persona_spec?: PersonaSpec;
  /** Sabit persona promptu (yalnızca itirazsız kapanış senaryosu). SPEECH_RULES ile sarılır. */
  persona_prompt?: string;
  briefing: PracticeBriefing;
  rubric: PracticeRubric;
  /** Kitap sayfası (sonuç kartı "Kitap sayfasını aç"). Birebir metin. */
  book_excerpt: string;
  sort_order: number;
}

// ─── Hakem çıktısı (Claude, structured) ──────────────────────────────────────
export interface JudgeEvidence { turn: number; quote: string }
export interface JudgeStep { key: string; score: 0 | 1 | 2; evidence: JudgeEvidence[]; note: string; uncertain: boolean }
export interface JudgeOutput {
  objection_triggered: boolean;
  steps: JudgeStep[];
  order_violations: Array<{ rule: string; detail: string }>;
  forbidden_hits: Array<{ key: string; severity: 'critical' | 'major' | 'minor'; turn: number; quote: string }>;
  summary_tr: string;
  best_moment: { turn: number; quote: string } | null;
  top_fix: { step: string; book_quote: string; example_tr: string } | null;
}

export interface TranscriptTurn { turn: number; role: 'user' | 'assistant'; text: string; seconds?: number }

export interface Deterministic {
  turns_user: number; turns_assistant: number;
  talk_ratio: number;              // danışman kelime oranı 0..1
  longest_turn_words: number;
  facts_found: string[]; facts_wrong: string[];
  forbidden_hits: Array<{ key: string; severity: 'critical' | 'major' | 'minor'; turn: number; quote: string }>;
  objection_triggered: boolean;
  objection_similarity: number;
}

export interface PracticeEvaluation {
  id: string; vapi_call_id: string; user_id: string; scenario_id: string; rubric_version: string;
  status: 'pending' | 'scored' | 'invalid' | 'error';
  invalid_reason: string | null;
  score: number | null; passed: boolean | null;
  step_scores: Record<string, number>;
  forbidden_hits: unknown[]; order_violations: unknown[];
  deterministic: Partial<Deterministic>;
  judge_output: JudgeOutput | null; judge_model: string | null; judge_cost_usd: number | null;
  duration_sec: number | null; created_at: string;
}
