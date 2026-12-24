import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type ActionCategory,
  type ActionDecision,
  type ActionPolicyRule,
  type ActionPolicyScope,
  type ActionPolicySnapshot,
  isActionCategory,
  isActionDecision,
  isActionPolicyScope,
  isMcpToolApprovalStatus,
  type McpToolApproval,
  type McpToolApprovalStatus,
  type UpsertActionPolicyRuleInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { databaseRow, databaseRows, requiredNumberColumn, requiredStringColumn } from "./database/database-rows";
import { withTransaction } from "./database/sqlite-transaction";
import { cachedStatement } from "./database/statement-cache";

export interface ActionPolicyDatabase {
  readonly connection: DatabaseSync;
}

function optionalStringColumn(row: DynamicRecord, column: string): string | null {
  const value = row[column];
  return typeof value === "string" ? value : null;
}

function ruleFromRow(row: DynamicRecord): ActionPolicyRule {
  const scope = requiredStringColumn(row, "scope");
  const category = requiredStringColumn(row, "category");
  const decision = requiredStringColumn(row, "decision");
  if (!isActionPolicyScope(scope)) throw new Error(`Invalid action policy scope in DB: ${scope}`);
  if (!isActionCategory(category)) throw new Error(`Invalid action policy category in DB: ${category}`);
  if (!isActionDecision(decision)) throw new Error(`Invalid action policy decision in DB: ${decision}`);
  return {
    id: requiredStringColumn(row, "id"),
    scope,
    targetId: optionalStringColumn(row, "target_id"),
    category,
    pattern: optionalStringColumn(row, "pattern"),
    decision,
    requireReviewStage: requiredNumberColumn(row, "require_review_stage") === 1,
    updatedAt: requiredStringColumn(row, "updated_at"),
  };
}

function mcpApprovalFromRow(row: DynamicRecord): McpToolApproval {
  const status = requiredStringColumn(row, "status");
  if (!isMcpToolApprovalStatus(status)) throw new Error(`Invalid MCP tool approval status in DB: ${status}`);
  return {
    serverId: requiredStringColumn(row, "server_id"),
    toolName: requiredStringColumn(row, "tool_name"),
    schemaHash: requiredStringColumn(row, "schema_hash"),
    status,
    reviewedBy: optionalStringColumn(row, "reviewed_by"),
    updatedAt: requiredStringColumn(row, "updated_at"),
  };
}

export class ActionPolicyStore {
  constructor(private readonly database: ActionPolicyDatabase) {}

  listRules(filter?: {
    scope?: ActionPolicyScope;
    targetId?: string | null;
    category?: ActionCategory;
  }): ActionPolicyRule[] {
    const db = this.database.connection;
    if (!filter) {
      return databaseRows(
        cachedStatement(
          db,
          "SELECT id, scope, target_id, category, pattern, decision, require_review_stage, updated_at FROM action_policy_rules ORDER BY scope DESC, category, id",
        ).all(),
      ).map(ruleFromRow);
    }
    const clauses: string[] = [];
    const params: (string | null)[] = [];
    if (filter.scope !== undefined) {
      clauses.push("scope = ?");
      params.push(filter.scope);
    }
    if (filter.targetId !== undefined) {
      if (filter.targetId === null) {
        clauses.push("target_id IS NULL");
      } else {
        clauses.push("target_id = ?");
        params.push(filter.targetId);
      }
    }
    if (filter.category !== undefined) {
      clauses.push("category = ?");
      params.push(filter.category);
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
    return databaseRows(
      db
        .prepare(
          `SELECT id, scope, target_id, category, pattern, decision, require_review_stage, updated_at FROM action_policy_rules${where} ORDER BY scope DESC, category, id`,
        )
        .all(...params),
    ).map(ruleFromRow);
  }

  upsertRule(input: UpsertActionPolicyRuleInput, now = new Date().toISOString()): ActionPolicyRule {
    const id = input.id?.trim() || randomUUID();
    const targetId = input.scope === "server" ? null : input.targetId;
    return withTransaction(this.database.connection, () => {
      cachedStatement(
        this.database.connection,
        `INSERT INTO action_policy_rules (id, scope, target_id, category, pattern, decision, require_review_stage, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           scope = excluded.scope,
           target_id = excluded.target_id,
           category = excluded.category,
           pattern = excluded.pattern,
           decision = excluded.decision,
           require_review_stage = excluded.require_review_stage,
           updated_at = excluded.updated_at`,
      ).run(
        id,
        input.scope,
        targetId,
        input.category,
        input.pattern,
        input.decision,
        input.requireReviewStage ? 1 : 0,
        now,
      );
      return {
        id,
        scope: input.scope,
        targetId,
        category: input.category,
        pattern: input.pattern,
        decision: input.decision,
        requireReviewStage: input.requireReviewStage,
        updatedAt: now,
      };
    });
  }

  deleteRule(id: string): boolean {
    return withTransaction(this.database.connection, () => {
      const result = cachedStatement(this.database.connection, "DELETE FROM action_policy_rules WHERE id = ?").run(id);
      return Number(result.changes) > 0;
    });
  }

  listMcpToolApprovals(serverId?: string): McpToolApproval[] {
    const db = this.database.connection;
    const rows =
      serverId === undefined
        ? cachedStatement(
            db,
            "SELECT server_id, tool_name, schema_hash, status, reviewed_by, updated_at FROM mcp_tool_approvals ORDER BY server_id, tool_name",
          ).all()
        : cachedStatement(
            db,
            "SELECT server_id, tool_name, schema_hash, status, reviewed_by, updated_at FROM mcp_tool_approvals WHERE server_id = ? ORDER BY tool_name",
          ).all(serverId);
    return databaseRows(rows).map(mcpApprovalFromRow);
  }

  getMcpToolApproval(serverId: string, toolName: string): McpToolApproval | null {
    const row = databaseRow(
      cachedStatement(
        this.database.connection,
        "SELECT server_id, tool_name, schema_hash, status, reviewed_by, updated_at FROM mcp_tool_approvals WHERE server_id = ? AND tool_name = ?",
      ).get(serverId, toolName),
    );
    return row ? mcpApprovalFromRow(row) : null;
  }

  saveMcpToolApproval(
    entry: {
      serverId: string;
      toolName: string;
      schemaHash: string;
      status: McpToolApprovalStatus;
      reviewedBy: string | null;
    },
    now = new Date().toISOString(),
  ): McpToolApproval {
    return withTransaction(this.database.connection, () => {
      cachedStatement(
        this.database.connection,
        `INSERT INTO mcp_tool_approvals (server_id, tool_name, schema_hash, status, reviewed_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(server_id, tool_name) DO UPDATE SET
           schema_hash = excluded.schema_hash,
           status = excluded.status,
           reviewed_by = excluded.reviewed_by,
           updated_at = excluded.updated_at`,
      ).run(entry.serverId, entry.toolName, entry.schemaHash, entry.status, entry.reviewedBy, now);
      return {
        ...entry,
        updatedAt: now,
      };
    });
  }

  snapshot(): ActionPolicySnapshot {
    return {
      rules: this.listRules(),
      mcpToolApprovals: this.listMcpToolApprovals(),
    };
  }
}

export function stricterDecision(left: ActionDecision, right: ActionDecision): ActionDecision {
  if (left === "deny" || right === "deny") return "deny";
  if (left === "ask" || right === "ask") return "ask";
  return "allow";
}
