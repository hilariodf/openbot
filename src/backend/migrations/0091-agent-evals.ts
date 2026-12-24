import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 91,
  name: "agent-evals",
  up: (db) =>
    db.exec(`
      CREATE TABLE IF NOT EXISTS eval_suites (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS eval_cases (
        id TEXT PRIMARY KEY NOT NULL,
        suite_id TEXT NOT NULL REFERENCES eval_suites(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        fixtures_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(fixtures_json)),
        assertions_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(assertions_json)),
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS eval_cases_suite
        ON eval_cases(suite_id);

      CREATE TABLE IF NOT EXISTS eval_runs (
        id TEXT PRIMARY KEY NOT NULL,
        suite_id TEXT NOT NULL REFERENCES eval_suites(id) ON DELETE CASCADE,
        candidate_provider TEXT NOT NULL,
        candidate_model TEXT NOT NULL,
        prompt_version_hash TEXT NOT NULL,
        passed_cases INTEGER NOT NULL CHECK(passed_cases >= 0),
        total_cases INTEGER NOT NULL CHECK(total_cases >= 0),
        pass_rate REAL NOT NULL CHECK(pass_rate >= 0 AND pass_rate <= 1),
        avg_latency_ms REAL NOT NULL CHECK(avg_latency_ms >= 0),
        total_cost_usd REAL NOT NULL CHECK(total_cost_usd >= 0),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS eval_runs_suite
        ON eval_runs(suite_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS eval_results (
        id TEXT PRIMARY KEY NOT NULL,
        run_id TEXT NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
        case_id TEXT NOT NULL REFERENCES eval_cases(id) ON DELETE CASCADE,
        passed INTEGER NOT NULL CHECK(passed IN (0, 1)),
        score REAL NOT NULL CHECK(score >= 0 AND score <= 1),
        latency_ms REAL NOT NULL CHECK(latency_ms >= 0),
        cost_usd REAL NOT NULL CHECK(cost_usd >= 0),
        output_preview TEXT NOT NULL DEFAULT '',
        failures_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(failures_json))
      );
      CREATE INDEX IF NOT EXISTS eval_results_run
        ON eval_results(run_id);
    `),
};
