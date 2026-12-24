// @vitest-environment node

import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { databaseRows, requiredStringColumn } from "./database/database-rows";
import { openHarnessDatabase, readAppliedVersions } from "./migration-harness";
import { migrateOpenBotDatabase } from "./openbot-database-schema";

const connections: DatabaseSync[] = [];
afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
});

function openMigrated(): DatabaseSync {
  const db = openHarnessDatabase();
  connections.push(db);
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return db;
}

describe("migration 0088 action policies and mcp quarantine", () => {
  it("applies version 88 and creates action_policy_rules and mcp_tool_approvals tables", () => {
    const db = openMigrated();
    expect(readAppliedVersions(db)).toContain(88);

    const tables = databaseRows(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('action_policy_rules', 'mcp_tool_approvals') ORDER BY name",
        )
        .all(),
    );
    expect(tables.map((row) => requiredStringColumn(row, "name"))).toEqual([
      "action_policy_rules",
      "mcp_tool_approvals",
    ]);
  });

  it("enforces decision check constraints on action_policy_rules", () => {
    const db = openMigrated();
    const insert = db.prepare(
      `INSERT INTO action_policy_rules (id, scope, target_id, category, pattern, decision, require_review_stage, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    insert.run("rule-1", "server", null, "shell_destructive", "rm -rf*", "deny", 1, "2026-12-24T00:00:00.000Z");

    expect(() =>
      insert.run("rule-2", "agent", "agent-1", "read", null, "invalid", 0, "2026-12-24T00:00:00.000Z"),
    ).toThrow();
    expect(() =>
      insert.run("rule-3", "invalid", "agent-1", "read", null, "allow", 0, "2026-12-24T00:00:00.000Z"),
    ).toThrow();
    expect(() =>
      insert.run("rule-4", "server", null, "unknown_category", null, "allow", 0, "2026-12-24T00:00:00.000Z"),
    ).toThrow();
  });

  it("enforces status check constraints and unique (server_id, tool_name) on mcp_tool_approvals", () => {
    const db = openMigrated();
    const insert = db.prepare(
      `INSERT INTO mcp_tool_approvals (server_id, tool_name, schema_hash, status, reviewed_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    insert.run("srv-1", "send_email", "abc123", "quarantined", null, "2026-12-24T00:00:00.000Z");

    expect(() =>
      insert.run("srv-1", "send_email", "def456", "approved", "owner", "2026-12-24T00:01:00.000Z"),
    ).toThrow();
    expect(() => insert.run("srv-1", "delete_file", "ghi789", "pending", null, "2026-12-24T00:01:00.000Z")).toThrow();
  });
});
