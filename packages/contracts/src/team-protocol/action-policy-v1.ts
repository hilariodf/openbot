import {
  ACTION_CATEGORIES,
  ACTION_DECISIONS,
  ACTION_POLICY_LIMITS,
  ACTION_POLICY_SCOPES,
  MCP_TOOL_APPROVAL_STATUSES,
} from "../ipc-action-policy";
import {
  adminRoute,
  boolean,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const ACTION_POLICY_CAPABILITY = "action-policy-v1";
export const ACTION_POLICY_ROUTES = {
  list: "/v1/action-policy",
  upsertRule: "/v1/action-policy/rules",
  deleteRule: "/v1/action-policy/rules/delete",
  reviewMcpTool: "/v1/action-policy/mcp-tools/review",
} as const;

const ruleWire = fields({
  id: identifier,
  scope: oneOf(...ACTION_POLICY_SCOPES),
  targetId: nullable(identifier),
  category: oneOf(...ACTION_CATEGORIES),
  pattern: nullable(string(ACTION_POLICY_LIMITS.maxPatternLength)),
  decision: oneOf(...ACTION_DECISIONS),
  requireReviewStage: boolean,
  updatedAt: string(64),
});

const mcpApprovalWire = fields({
  serverId: identifier,
  toolName: string(ACTION_POLICY_LIMITS.maxToolNameLength),
  schemaHash: string(ACTION_POLICY_LIMITS.maxSchemaHashLength),
  status: oneOf(...MCP_TOOL_APPROVAL_STATUSES),
  reviewedBy: nullable(identifier),
  updatedAt: string(64),
});

const snapshotWire = fields({
  rules: list(ruleWire, ACTION_POLICY_LIMITS.maxRules),
  mcpToolApprovals: list(mcpApprovalWire, ACTION_POLICY_LIMITS.maxMcpApprovals),
});

export const ACTION_POLICY_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [ACTION_POLICY_ROUTES.list, adminRoute(empty, snapshotWire)],
  [
    ACTION_POLICY_ROUTES.upsertRule,
    adminRoute(
      fields(
        {
          scope: oneOf(...ACTION_POLICY_SCOPES),
          targetId: nullable(identifier),
          category: oneOf(...ACTION_CATEGORIES),
          pattern: nullable(string(ACTION_POLICY_LIMITS.maxPatternLength)),
          decision: oneOf(...ACTION_DECISIONS),
          requireReviewStage: boolean,
        },
        { id: identifier },
      ),
      ruleWire,
    ),
  ],
  [ACTION_POLICY_ROUTES.deleteRule, adminRoute(fields({ id: identifier }), fields({ deleted: boolean }))],
  [
    ACTION_POLICY_ROUTES.reviewMcpTool,
    adminRoute(
      fields({
        serverId: identifier,
        toolName: string(ACTION_POLICY_LIMITS.maxToolNameLength),
        schemaHash: string(ACTION_POLICY_LIMITS.maxSchemaHashLength),
        decision: oneOf("approved", "denied"),
      }),
      mcpApprovalWire,
    ),
  ],
]);
