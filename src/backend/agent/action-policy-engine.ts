import { createHash } from "node:crypto";
import type {
  ActionCategory,
  ActionDecision,
  ActionPolicyRule,
  ActionPolicySnapshot,
  McpToolApproval,
  UpsertActionPolicyRuleInput,
} from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Schema } from "effect";
import { type ActionPolicyStore, stricterDecision } from "../action-policy-store";

const logger = createOpenBotLogger("action-policy-engine");

export class ActionPolicyError extends Schema.TaggedError<ActionPolicyError>()("ActionPolicyError", {
  code: Schema.Literals(["mcp_tool_not_found", "schema_hash_mismatch", "invalid_rule"]),
  message: Schema.String,
}) {}

export interface McpCatalogToolDescriptor {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: unknown;
}

export interface ActionEvaluationInput {
  readonly agentId: string;
  readonly category: ActionCategory;
  readonly subject: string;
  readonly mcpServerId?: string;
  readonly mcpToolName?: string;
  readonly mcpSchemaHash?: string;
}

export interface ActionEvaluationResult {
  readonly decision: ActionDecision;
  readonly reason: string;
  readonly requireReviewStage: boolean;
  readonly quarantined: boolean;
}

export interface ActionPolicyEvaluator {
  evaluateSync(input: ActionEvaluationInput): ActionEvaluationResult;
}

const DESTRUCTIVE_SHELL_PATTERNS: readonly RegExp[] = [
  /\brm\s+(?:-[A-Za-z]*r[A-Za-z]*\s+|-[A-Za-z]*f[A-Za-z]*\s+){1,}/u,
  /\brm\s+-[A-Za-z]*rf\b|\brm\s+-[A-Za-z]*fr\b/u,
  /\bgit\s+push\s+(?:--force|-f|--force-with-lease)\b/u,
  /\bgit\s+reset\s+--hard\b/u,
  /\b(?:drop|truncate)\s+(?:table|database|schema)\b/iu,
  /\bchmod\s+-R\s+777\b/u,
  /\bmkfs(?:\.[a-z0-9]+)?\b/u,
  /\bdd\s+if=/u,
];

const WRITE_SHELL_PATTERNS: readonly RegExp[] = [
  /\b(?:curl|wget)\b.*(?:-X\s*(?:POST|PUT|DELETE|PATCH)|--data|-d\s)/iu,
  /\b(?:mv|cp|mkdir|touch|tee|sed\s+-i|perl\s+-pi)\b/u,
  />\s*\S+/u,
];

const NETWORK_SHELL_PATTERNS: readonly RegExp[] = [/\b(?:curl|wget|nc|netcat|ssh|scp|rsync)\b/u];

export function classifyShellCommandCategory(command: string): ActionCategory {
  const normalized = command.trim();
  if (DESTRUCTIVE_SHELL_PATTERNS.some((pattern) => pattern.test(normalized))) return "shell_destructive";
  if (WRITE_SHELL_PATTERNS.some((pattern) => pattern.test(normalized))) return "external_write";
  if (NETWORK_SHELL_PATTERNS.some((pattern) => pattern.test(normalized))) return "network_egress";
  return "read";
}

function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalizeJson).join(",")}]`;
  const parts = Object.entries(value)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalizeJson(entryValue)}`);
  return `{${parts.join(",")}}`;
}

export function canonicalToolSchemaHash(tool: McpCatalogToolDescriptor): string {
  const canonical = canonicalizeJson({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema ?? null,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function patternMatches(pattern: string | null, subject: string): boolean {
  if (pattern === null) return true;
  const trimmed = pattern.trim();
  if (trimmed === "" || trimmed === "*") return true;
  const escaped = trimmed.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "iu").test(subject);
}

function evaluateRuleSet(
  rules: readonly ActionPolicyRule[],
  subject: string,
): { matched: boolean; decision: ActionDecision; requireReviewStage: boolean; reason: string } {
  let matched = false;
  let decision: ActionDecision = "allow";
  let requireReviewStage = false;
  const reasons: string[] = [];

  for (const rule of rules) {
    if (!patternMatches(rule.pattern, subject)) continue;
    matched = true;
    decision = stricterDecision(decision, rule.decision);
    requireReviewStage = requireReviewStage || rule.requireReviewStage;
    reasons.push(`${rule.scope}:${rule.category}:${rule.decision}`);
  }

  return {
    matched,
    decision,
    requireReviewStage,
    reason: reasons.join(", "),
  };
}

export class ActionPolicyEngine implements ActionPolicyEvaluator {
  constructor(private readonly store: ActionPolicyStore) {}

  evaluateSync(input: ActionEvaluationInput): ActionEvaluationResult {
    const serverRules = this.store.listRules({ scope: "server", targetId: null, category: input.category });
    const agentRules = this.store.listRules({ scope: "agent", targetId: input.agentId, category: input.category });
    const serverResult = evaluateRuleSet(serverRules, input.subject);
    const agentResult = evaluateRuleSet(agentRules, input.subject);

    let decision: ActionDecision = "allow";
    const requireReviewStage = serverResult.requireReviewStage || agentResult.requireReviewStage;
    const reasons: string[] = [];
    let quarantined = false;

    if (serverResult.matched && serverResult.decision === "deny") {
      return {
        decision: "deny",
        reason: `Blocked by server policy (${serverResult.reason})`,
        requireReviewStage,
        quarantined: false,
      };
    }

    if (serverResult.matched) {
      decision = stricterDecision(decision, serverResult.decision);
      reasons.push(serverResult.reason);
    }
    if (agentResult.matched) {
      decision = stricterDecision(decision, agentResult.decision);
      reasons.push(agentResult.reason);
    }

    if (input.mcpServerId && input.mcpToolName) {
      const approval = this.store.getMcpToolApproval(input.mcpServerId, input.mcpToolName);
      if (!approval) {
        quarantined = true;
        decision = stricterDecision(decision, "ask");
        reasons.push("mcp:unreviewed");
      } else if (approval.status === "denied") {
        return {
          decision: "deny",
          reason: `MCP tool ${input.mcpServerId}:${input.mcpToolName} is denied`,
          requireReviewStage,
          quarantined: false,
        };
      } else if (approval.status === "quarantined") {
        quarantined = true;
        decision = stricterDecision(decision, "ask");
        reasons.push("mcp:quarantined");
      } else if (input.mcpSchemaHash && approval.schemaHash !== input.mcpSchemaHash) {
        this.store.saveMcpToolApproval({
          serverId: input.mcpServerId,
          toolName: input.mcpToolName,
          schemaHash: input.mcpSchemaHash,
          status: "quarantined",
          reviewedBy: null,
        });
        logger.warn("Re-quarantined MCP tool after schema hash change.", {
          serverId: input.mcpServerId,
          toolName: input.mcpToolName,
        });
        quarantined = true;
        decision = stricterDecision(decision, "ask");
        reasons.push("mcp:schema-changed");
      }
    }

    return {
      decision,
      reason: reasons.length > 0 ? reasons.join("; ") : "default-allow",
      requireReviewStage,
      quarantined,
    };
  }

  readonly evaluateAction = Effect.fn("ActionPolicyEngine.evaluateAction")(function* (
    this: ActionPolicyEngine,
    input: ActionEvaluationInput,
  ) {
    return yield* Effect.sync(() => this.evaluateSync(input));
  });

  reconcileSync(
    serverId: string,
    tools: readonly McpCatalogToolDescriptor[],
  ): { newlyQuarantined: string[]; schemaChanged: string[]; unchanged: string[] } {
    const newlyQuarantined: string[] = [];
    const schemaChanged: string[] = [];
    const unchanged: string[] = [];

    for (const tool of tools) {
      const hash = canonicalToolSchemaHash(tool);
      const existing = this.store.getMcpToolApproval(serverId, tool.name);
      if (!existing) {
        this.store.saveMcpToolApproval({
          serverId,
          toolName: tool.name,
          schemaHash: hash,
          status: "quarantined",
          reviewedBy: null,
        });
        newlyQuarantined.push(tool.name);
      } else if (existing.schemaHash !== hash) {
        this.store.saveMcpToolApproval({
          serverId,
          toolName: tool.name,
          schemaHash: hash,
          status: "quarantined",
          reviewedBy: null,
        });
        schemaChanged.push(tool.name);
      } else {
        unchanged.push(tool.name);
      }
    }

    return { newlyQuarantined, schemaChanged, unchanged };
  }

  readonly reconcileMcpToolCatalog = Effect.fn("ActionPolicyEngine.reconcileMcpToolCatalog")(function* (
    this: ActionPolicyEngine,
    serverId: string,
    tools: readonly McpCatalogToolDescriptor[],
  ) {
    return yield* Effect.sync(() => this.reconcileSync(serverId, tools));
  });

  readonly reviewQuarantinedTool = Effect.fn("ActionPolicyEngine.reviewQuarantinedTool")(function* (
    this: ActionPolicyEngine,
    input: {
      serverId: string;
      toolName: string;
      schemaHash: string;
      decision: "approved" | "denied";
      reviewedBy: string;
    },
  ): Effect.fn.Return<McpToolApproval, ActionPolicyError> {
    const existing = this.store.getMcpToolApproval(input.serverId, input.toolName);
    if (!existing) {
      return yield* new ActionPolicyError({
        code: "mcp_tool_not_found",
        message: `MCP tool ${input.serverId}:${input.toolName} was not found.`,
      });
    }
    if (existing.schemaHash !== input.schemaHash) {
      return yield* new ActionPolicyError({
        code: "schema_hash_mismatch",
        message: `MCP tool ${input.serverId}:${input.toolName} schema changed since review started.`,
      });
    }
    return this.store.saveMcpToolApproval({
      serverId: input.serverId,
      toolName: input.toolName,
      schemaHash: existing.schemaHash,
      status: input.decision,
      reviewedBy: input.reviewedBy,
    });
  });

  snapshot(): ActionPolicySnapshot {
    return this.store.snapshot();
  }

  upsertRule(input: UpsertActionPolicyRuleInput): ActionPolicyRule {
    return this.store.upsertRule(input);
  }

  deleteRule(id: string): boolean {
    return this.store.deleteRule(id);
  }
}
