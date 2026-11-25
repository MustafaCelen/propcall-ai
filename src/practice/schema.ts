// Pratik Yap — değerlendirme tabloları (db.ts initDb'den çağrılır). Senaryolar koddan gelir (scenarios.ts).
import type { Pool } from 'pg';

export async function initPracticeSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS practice_evaluations (
      id                TEXT PRIMARY KEY,
      vapi_call_id      TEXT NOT NULL UNIQUE,
      user_id           TEXT NOT NULL REFERENCES users(id),
      scenario_id       TEXT NOT NULL,
      rubric_version    TEXT NOT NULL,
      status            TEXT NOT NULL,
      invalid_reason    TEXT,
      score             NUMERIC(5,2),
      passed            BOOLEAN,
      step_scores       JSONB NOT NULL DEFAULT '{}',
      forbidden_hits    JSONB NOT NULL DEFAULT '[]',
      order_violations  JSONB NOT NULL DEFAULT '[]',
      deterministic     JSONB NOT NULL DEFAULT '{}',
      judge_output      JSONB,
      judge_model       TEXT,
      judge_cost_usd    NUMERIC(10,6),
      duration_sec      INT,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_pe_user_scenario_time ON practice_evaluations (user_id, scenario_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pe_time ON practice_evaluations (created_at);
  `);
}
