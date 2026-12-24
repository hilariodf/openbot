// @vitest-environment node

import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { databaseRows, requiredStringColumn } from "./database/database-rows";
import { openHarnessDatabase } from "./migration-harness";
import { migrateOpenBotDatabase } from "./openbot-database-schema";

const connections: DatabaseSync[] = [];
afterEach(() => {
  for (const db of connections.splice(0)) db.close();
});

function openMigratedDatabase(): DatabaseSync {
  const db = openHarnessDatabase();
  connections.push(db);
  db.exec("PRAGMA foreign_keys = ON;");
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return db;
}

describe("migration 0089 budgets-and-routing", () => {
  it("creates budget_policies, budget_alerts, and routing_policies tables", () => {
    const db = openMigratedDatabase();
    const tables = databaseRows(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('budget_policies', 'budget_alerts', 'routing_policies') ORDER BY name",
        )
        .all(),
    ).map((row) => requiredStringColumn(row, "name"));
    expect(tables).toEqual(["budget_alerts", "budget_policies", "routing_policies"]);
  });

  it("enforces CHECK constraints on budget_policies, budget_alerts, and routing_policies", () => {
    const db = openMigratedDatabase();
    const now = "2026-12-24T00:00:00.000Z";

    // Invalid scope
    expect(() =>
      db
        .prepare(
          "INSERT INTO budget_policies (id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("b1", "invalid", null, "daily", 10, null, 0.8, 1, null, now),
    ).toThrow();

    // Invalid period
    expect(() =>
      db
        .prepare(
          "INSERT INTO budget_policies (id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("b2", "server", null, "weekly", 10, null, 0.8, 1, null, now),
    ).toThrow();

    // Invalid warn_ratio (<= 0 or > 1)
    expect(() =>
      db
        .prepare(
          "INSERT INTO budget_policies (id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("b3", "server", null, "daily", 10, null, 0, 1, null, now),
    ).toThrow();
    expect(() =>
      db
        .prepare(
          "INSERT INTO budget_policies (id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("b4", "server", null, "daily", 10, null, 1.2, 1, null, now),
    ).toThrow();

    // Invalid hard_stop
    expect(() =>
      db
        .prepare(
          "INSERT INTO budget_policies (id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("b5", "server", null, "daily", 10, null, 0.8, 2, null, now),
    ).toThrow();

    // Valid budget policy
    db.prepare(
      "INSERT INTO budget_policies (id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("bp-1", "agent", "agent-1", "daily", 25, 100000, 0.8, 1, null, now);

    // Invalid alert level
    expect(() =>
      db
        .prepare(
          "INSERT INTO budget_alerts (id, policy_id, level, period_key, spend_usd, spend_tokens, triggered_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run("ba-bad", "bp-1", "critical", "2026-12-24", 20, 50000, now),
    ).toThrow();

    // Invalid routing mode
    expect(() =>
      db
        .prepare(
          "INSERT INTO routing_policies (agent_id, mode, light_provider, light_model, heavy_provider, heavy_model, proactive_backup_threshold_ratio, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("agent-1", "hybrid", null, null, null, null, 0.15, now),
    ).toThrow();

    // Invalid proactive_backup_threshold_ratio
    expect(() =>
      db
        .prepare(
          "INSERT INTO routing_policies (agent_id, mode, light_provider, light_model, heavy_provider, heavy_model, proactive_backup_threshold_ratio, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("agent-1", "auto", null, null, null, null, 1.5, now),
    ).toThrow();
  });

  it("enforces unique (policy_id, level, period_key) and cascades deletes from budget_policies to budget_alerts", () => {
    const db = openMigratedDatabase();
    const now = "2026-12-24T00:00:00.000Z";
    db.prepare(
      "INSERT INTO budget_policies (id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("bp-1", "server", null, "monthly", 100, null, 0.8, 1, null, now);

    db.prepare(
      "INSERT INTO budget_alerts (id, policy_id, level, period_key, spend_usd, spend_tokens, triggered_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("ba-1", "bp-1", "warn", "2026-12", 82, 200000, now);

    expect(() =>
      db
        .prepare(
          "INSERT INTO budget_alerts (id, policy_id, level, period_key, spend_usd, spend_tokens, triggered_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run("ba-2", "bp-1", "warn", "2026-12", 85, 220000, now),
    ).toThrow();

    db.prepare("DELETE FROM budget_policies WHERE id = ?").run("bp-1");
    const alerts = databaseRows(db.prepare("SELECT id FROM budget_alerts WHERE policy_id = ?").all("bp-1"));
    expect(alerts).toHaveLength(0);
  });
});
