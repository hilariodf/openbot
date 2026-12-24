import { isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const ACTION_CATEGORIES = [
  "read",
  "workspace_write",
  "external_write",
  "shell_destructive",
  "network_egress",
  "messaging_send",
  "payment_action",
  "mcp_tool",
] as const;
export type ActionCategory = (typeof ACTION_CATEGORIES)[number];

export const ACTION_DECISIONS = ["allow", "ask", "deny"] as const;
export type ActionDecision = (typeof ACTION_DECISIONS)[number];

export const ACTION_POLICY_SCOPES = ["server", "agent"] as const;
export type ActionPolicyScope = (typeof ACTION_POLICY_SCOPES)[number];

export const MCP_TOOL_APPROVAL_STATUSES = ["quarantined", "approved", "denied"] as const;
export type McpToolApprovalStatus = (typeof MCP_TOOL_APPROVAL_STATUSES)[number];

export interface ActionPolicyRule {
  readonly id: string;
  readonly scope: ActionPolicyScope;
  readonly targetId: string | null;
  readonly category: ActionCategory;
  readonly pattern: string | null;
  readonly decision: ActionDecision;
  readonly requireReviewStage: boolean;
  readonly updatedAt: string;
}

export interface UpsertActionPolicyRuleInput {
  readonly id?: string;
  readonly scope: ActionPolicyScope;
  readonly targetId: string | null;
  readonly category: ActionCategory;
  readonly pattern: string | null;
  readonly decision: ActionDecision;
  readonly requireReviewStage: boolean;
}

export interface DeleteActionPolicyRuleInput {
  readonly id: string;
}

export interface McpToolApproval {
  readonly serverId: string;
  readonly toolName: string;
  readonly schemaHash: string;
  readonly status: McpToolApprovalStatus;
  readonly reviewedBy: string | null;
  readonly updatedAt: string;
}

export interface ReviewMcpToolInput {
  readonly serverId: string;
  readonly toolName: string;
  readonly schemaHash: string;
  readonly decision: "approved" | "denied";
}

export interface ActionPolicySnapshot {
  readonly rules: readonly ActionPolicyRule[];
  readonly mcpToolApprovals: readonly McpToolApproval[];
}

export const ACTION_POLICY_LIMITS = {
  maxIdLength: 128,
  maxPatternLength: 512,
  maxToolNameLength: 256,
  maxSchemaHashLength: 128,
  maxRules: 500,
  maxMcpApprovals: 2_000,
} as const;

function parseBoundedText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.trim().length === 0 || value.length > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.trim();
}

function parseOptionalBoundedText(value: unknown, max: number, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (!isString(value)) throw new Error(`Invalid ${label}.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > max) throw new Error(`Invalid ${label}.`);
  return trimmed;
}

export function isActionCategory(value: unknown): value is ActionCategory {
  return isOneOf(ACTION_CATEGORIES, value);
}

export function isActionDecision(value: unknown): value is ActionDecision {
  return isOneOf(ACTION_DECISIONS, value);
}

export function isActionPolicyScope(value: unknown): value is ActionPolicyScope {
  return isOneOf(ACTION_POLICY_SCOPES, value);
}

export function isMcpToolApprovalStatus(value: unknown): value is McpToolApprovalStatus {
  return isOneOf(MCP_TOOL_APPROVAL_STATUSES, value);
}

export function parseUpsertActionPolicyRuleInput(value: unknown): UpsertActionPolicyRuleInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid action policy rule input.");
  const scope = value.scope;
  if (!isActionPolicyScope(scope)) throw new Error("Invalid action policy scope.");
  const category = value.category;
  if (!isActionCategory(category)) throw new Error("Invalid action policy category.");
  const decision = value.decision;
  if (!isActionDecision(decision)) throw new Error("Invalid action policy decision.");
  if (!isBoolean(value.requireReviewStage)) throw new Error("Invalid requireReviewStage flag.");
  const targetId = parseOptionalBoundedText(value.targetId, ACTION_POLICY_LIMITS.maxIdLength, "targetId");
  if (scope === "agent" && targetId === null) {
    throw new Error("Agent-scoped action policy rule requires targetId.");
  }
  const id =
    value.id === undefined ? undefined : parseBoundedText(value.id, ACTION_POLICY_LIMITS.maxIdLength, "rule id");
  const pattern = parseOptionalBoundedText(value.pattern, ACTION_POLICY_LIMITS.maxPatternLength, "pattern");
  return {
    ...(id !== undefined ? { id } : {}),
    scope,
    targetId: scope === "server" ? null : targetId,
    category,
    pattern,
    decision,
    requireReviewStage: value.requireReviewStage,
  };
}

export function parseDeleteActionPolicyRuleInput(value: unknown): DeleteActionPolicyRuleInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid delete action policy rule input.");
  return { id: parseBoundedText(value.id, ACTION_POLICY_LIMITS.maxIdLength, "rule id") };
}

export function parseReviewMcpToolInput(value: unknown): ReviewMcpToolInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid MCP tool review input.");
  const decision = value.decision;
  if (decision !== "approved" && decision !== "denied") {
    throw new Error("Invalid MCP tool review decision.");
  }
  return {
    serverId: parseBoundedText(value.serverId, ACTION_POLICY_LIMITS.maxIdLength, "serverId"),
    toolName: parseBoundedText(value.toolName, ACTION_POLICY_LIMITS.maxToolNameLength, "toolName"),
    schemaHash: parseBoundedText(value.schemaHash, ACTION_POLICY_LIMITS.maxSchemaHashLength, "schemaHash"),
    decision,
  };
}

export function decodeActionPolicyRule(value: unknown): ActionPolicyRule {
  if (!isDynamicRecord(value)) throw new Error("Invalid action policy rule.");
  if (!isActionPolicyScope(value.scope)) throw new Error("Invalid action policy scope.");
  if (!isActionCategory(value.category)) throw new Error("Invalid action policy category.");
  if (!isActionDecision(value.decision)) throw new Error("Invalid action policy decision.");
  if (!isBoolean(value.requireReviewStage)) throw new Error("Invalid requireReviewStage.");
  if (!isString(value.updatedAt)) throw new Error("Invalid updatedAt.");
  return {
    id: parseBoundedText(value.id, ACTION_POLICY_LIMITS.maxIdLength, "rule id"),
    scope: value.scope,
    targetId: parseOptionalBoundedText(value.targetId, ACTION_POLICY_LIMITS.maxIdLength, "targetId"),
    category: value.category,
    pattern: parseOptionalBoundedText(value.pattern, ACTION_POLICY_LIMITS.maxPatternLength, "pattern"),
    decision: value.decision,
    requireReviewStage: value.requireReviewStage,
    updatedAt: value.updatedAt,
  };
}

export function decodeMcpToolApproval(value: unknown): McpToolApproval {
  if (!isDynamicRecord(value)) throw new Error("Invalid MCP tool approval.");
  if (!isMcpToolApprovalStatus(value.status)) throw new Error("Invalid MCP tool approval status.");
  if (!isString(value.updatedAt)) throw new Error("Invalid updatedAt.");
  return {
    serverId: parseBoundedText(value.serverId, ACTION_POLICY_LIMITS.maxIdLength, "serverId"),
    toolName: parseBoundedText(value.toolName, ACTION_POLICY_LIMITS.maxToolNameLength, "toolName"),
    schemaHash: parseBoundedText(value.schemaHash, ACTION_POLICY_LIMITS.maxSchemaHashLength, "schemaHash"),
    status: value.status,
    reviewedBy: parseOptionalBoundedText(value.reviewedBy, ACTION_POLICY_LIMITS.maxIdLength, "reviewedBy"),
    updatedAt: value.updatedAt,
  };
}

export function decodeActionPolicySnapshot(value: unknown): ActionPolicySnapshot {
  if (!isDynamicRecord(value)) throw new Error("Invalid action policy snapshot.");
  if (!Array.isArray(value.rules) || !Array.isArray(value.mcpToolApprovals)) {
    throw new Error("Invalid action policy snapshot lists.");
  }
  return {
    rules: value.rules.map(decodeActionPolicyRule),
    mcpToolApprovals: value.mcpToolApprovals.map(decodeMcpToolApproval),
  };
}
