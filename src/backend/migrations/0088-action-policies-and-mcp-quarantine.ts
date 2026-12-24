import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 88,
  name: "action-policies-and-mcp-quarantine",
  up: (db) =>
    db.exec(`
      CREATE TABLE IF NOT EXISTS action_policy_rules (
        id TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('server', 'agent')),
        target_id TEXT,
        category TEXT NOT NULL CHECK(category IN (
          'read',
          'workspace_write',
          'external_write',
          'shell_destructive',
          'network_egress',
          'messaging_send',
          'payment_action',
          'mcp_tool'
        )),
        pattern TEXT,
        decision TEXT NOT NULL CHECK(decision IN ('allow', 'ask', 'deny')),
        require_review_stage INTEGER NOT NULL DEFAULT 0 CHECK(require_review_stage IN (0, 1)),
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS action_policy_rules_scope_category
        ON action_policy_rules(scope, target_id, category);

      CREATE TABLE IF NOT EXISTS mcp_tool_approvals (
        server_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        schema_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('quarantined', 'approved', 'denied')),
        reviewed_by TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (server_id, tool_name)
      );
      CREATE INDEX IF NOT EXISTS mcp_tool_approvals_status
        ON mcp_tool_approvals(status);
    `),
};
