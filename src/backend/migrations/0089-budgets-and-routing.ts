import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 89,
  name: "budgets-and-routing",
  up: (db) =>
    db.exec(`
      CREATE TABLE IF NOT EXISTS budget_policies (
        id TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('server', 'agent', 'channel', 'routine')),
        target_id TEXT,
        period TEXT NOT NULL CHECK(period IN ('daily', 'monthly')),
        max_usd REAL CHECK(max_usd IS NULL OR max_usd >= 0),
        max_tokens INTEGER CHECK(max_tokens IS NULL OR max_tokens >= 0),
        warn_ratio REAL NOT NULL DEFAULT 0.8 CHECK(warn_ratio > 0 AND warn_ratio <= 1),
        hard_stop INTEGER NOT NULL DEFAULT 1 CHECK(hard_stop IN (0, 1)),
        override_until TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS budget_policies_scope_target
        ON budget_policies(scope, target_id, period);

      CREATE TABLE IF NOT EXISTS budget_alerts (
        id TEXT PRIMARY KEY NOT NULL,
        policy_id TEXT NOT NULL REFERENCES budget_policies(id) ON DELETE CASCADE,
        level TEXT NOT NULL CHECK(level IN ('warn', 'hard_stop')),
        period_key TEXT NOT NULL,
        spend_usd REAL NOT NULL DEFAULT 0,
        spend_tokens INTEGER NOT NULL DEFAULT 0,
        triggered_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS budget_alerts_policy_level_period
        ON budget_alerts(policy_id, level, period_key);

      CREATE TABLE IF NOT EXISTS routing_policies (
        agent_id TEXT PRIMARY KEY NOT NULL,
        mode TEXT NOT NULL DEFAULT 'fixed' CHECK(mode IN ('fixed', 'auto')),
        light_provider TEXT,
        light_model TEXT,
        heavy_provider TEXT,
        heavy_model TEXT,
        proactive_backup_threshold_ratio REAL NOT NULL DEFAULT 0.15 CHECK(proactive_backup_threshold_ratio >= 0 AND proactive_backup_threshold_ratio <= 1),
        updated_at TEXT NOT NULL
      );
    `),
};
