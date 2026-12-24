import { BUDGET_ALERT_LEVELS, BUDGET_PERIODS, BUDGET_SCOPES, FINOPS_LIMITS, ROUTING_MODES } from "../ipc-finops";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const FINOPS_BUDGETS_CAPABILITY = "finops-budgets-v1";
export const FINOPS_BUDGETS_ROUTES = {
  snapshot: "/v1/finops",
  upsertBudget: "/v1/finops/budgets",
  deleteBudget: "/v1/finops/budgets/delete",
  grantOverride: "/v1/finops/budgets/override",
  upsertRouting: "/v1/finops/routing",
} as const;

const nonNegativeNumber: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Invalid FinOps number.");
  }
  return value;
};

const ratio =
  (allowZero: boolean): AdminDecoder =>
  (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid FinOps ratio.");
    if (allowZero ? value < 0 || value > 1 : value <= 0 || value > 1) throw new Error("Invalid FinOps ratio.");
    return value;
  };

const budgetPolicyWire = fields({
  id: identifier,
  scope: oneOf(...BUDGET_SCOPES),
  targetId: nullable(identifier),
  period: oneOf(...BUDGET_PERIODS),
  maxUsd: nullable(nonNegativeNumber),
  maxTokens: nullable(count),
  warnRatio: ratio(false),
  hardStop: boolean,
  overrideUntil: nullable(string(64)),
  updatedAt: string(64),
});

const budgetAlertWire = fields({
  id: identifier,
  policyId: identifier,
  level: oneOf(...BUDGET_ALERT_LEVELS),
  periodKey: string(32),
  spendUsd: nonNegativeNumber,
  spendTokens: nonNegativeNumber,
  triggeredAt: string(64),
});

const routingPolicyWire = fields({
  agentId: identifier,
  mode: oneOf(...ROUTING_MODES),
  lightProvider: nullable(identifier),
  lightModel: nullable(string(FINOPS_LIMITS.maxModelLength)),
  heavyProvider: nullable(identifier),
  heavyModel: nullable(string(FINOPS_LIMITS.maxModelLength)),
  proactiveBackupThresholdRatio: ratio(true),
  updatedAt: string(64),
});

const snapshotWire = fields({
  budgets: list(budgetPolicyWire, FINOPS_LIMITS.maxBudgets),
  alerts: list(budgetAlertWire, FINOPS_LIMITS.maxAlerts),
  routingPolicies: list(routingPolicyWire, FINOPS_LIMITS.maxRoutingPolicies),
});

export const FINOPS_BUDGETS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [FINOPS_BUDGETS_ROUTES.snapshot, adminRoute(empty, snapshotWire)],
  [
    FINOPS_BUDGETS_ROUTES.upsertBudget,
    adminRoute(
      fields(
        {
          scope: oneOf(...BUDGET_SCOPES),
          targetId: nullable(identifier),
          period: oneOf(...BUDGET_PERIODS),
          maxUsd: nullable(nonNegativeNumber),
          maxTokens: nullable(count),
          warnRatio: ratio(false),
          hardStop: boolean,
        },
        { id: identifier, overrideUntil: nullable(string(64)) },
      ),
      budgetPolicyWire,
    ),
  ],
  [FINOPS_BUDGETS_ROUTES.deleteBudget, adminRoute(fields({ id: identifier }), fields({ deleted: boolean }))],
  [
    FINOPS_BUDGETS_ROUTES.grantOverride,
    adminRoute(fields({ id: identifier, overrideUntil: nullable(string(64)) }), budgetPolicyWire),
  ],
  [
    FINOPS_BUDGETS_ROUTES.upsertRouting,
    adminRoute(
      fields({
        agentId: identifier,
        mode: oneOf(...ROUTING_MODES),
        lightProvider: nullable(identifier),
        lightModel: nullable(string(FINOPS_LIMITS.maxModelLength)),
        heavyProvider: nullable(identifier),
        heavyModel: nullable(string(FINOPS_LIMITS.maxModelLength)),
        proactiveBackupThresholdRatio: ratio(true),
      }),
      routingPolicyWire,
    ),
  ],
]);
