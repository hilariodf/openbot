import { isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const BUDGET_SCOPES = ["server", "agent", "channel", "routine"] as const;
export type BudgetScope = (typeof BUDGET_SCOPES)[number];

export const BUDGET_PERIODS = ["daily", "monthly"] as const;
export type BudgetPeriod = (typeof BUDGET_PERIODS)[number];

export const BUDGET_ALERT_LEVELS = ["warn", "hard_stop"] as const;
export type BudgetAlertLevel = (typeof BUDGET_ALERT_LEVELS)[number];

export const ROUTING_MODES = ["fixed", "auto"] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

export const TASK_ROUTING_KINDS = [
  "routine_check",
  "summary",
  "proactive",
  "chat",
  "code_multifile",
  "deep_reasoning",
] as const;
export type TaskRoutingKind = (typeof TASK_ROUTING_KINDS)[number];

export interface BudgetPolicy {
  readonly id: string;
  readonly scope: BudgetScope;
  readonly targetId: string | null;
  readonly period: BudgetPeriod;
  readonly maxUsd: number | null;
  readonly maxTokens: number | null;
  readonly warnRatio: number;
  readonly hardStop: boolean;
  readonly overrideUntil: string | null;
  readonly updatedAt: string;
}

export interface BudgetAlert {
  readonly id: string;
  readonly policyId: string;
  readonly level: BudgetAlertLevel;
  readonly periodKey: string;
  readonly spendUsd: number;
  readonly spendTokens: number;
  readonly triggeredAt: string;
}

export interface BudgetWarning {
  readonly policyId: string;
  readonly scope: BudgetScope;
  readonly targetId: string | null;
  readonly period: BudgetPeriod;
  readonly level: BudgetAlertLevel;
  readonly ratio: number;
  readonly spendUsd: number;
  readonly spendTokens: number;
}

export interface RoutingPolicy {
  readonly agentId: string;
  readonly mode: RoutingMode;
  readonly lightProvider: string | null;
  readonly lightModel: string | null;
  readonly heavyProvider: string | null;
  readonly heavyModel: string | null;
  readonly proactiveBackupThresholdRatio: number;
  readonly updatedAt: string;
}

export interface QuotaForecast {
  readonly remainingRatio: number;
  readonly burnRatePerHour: number;
  readonly estimatedMinutesLeft: number | null;
  readonly shouldSwitchToBackup: boolean;
}

export interface FinOpsSnapshot {
  readonly budgets: readonly BudgetPolicy[];
  readonly alerts: readonly BudgetAlert[];
  readonly routingPolicies: readonly RoutingPolicy[];
}

export interface UpsertBudgetPolicyInput {
  readonly id?: string;
  readonly scope: BudgetScope;
  readonly targetId: string | null;
  readonly period: BudgetPeriod;
  readonly maxUsd: number | null;
  readonly maxTokens: number | null;
  readonly warnRatio: number;
  readonly hardStop: boolean;
  readonly overrideUntil?: string | null;
}

export interface DeleteBudgetPolicyInput {
  readonly id: string;
}

export interface GrantBudgetOverrideInput {
  readonly id: string;
  readonly overrideUntil: string | null;
}

export interface UpsertRoutingPolicyInput {
  readonly agentId: string;
  readonly mode: RoutingMode;
  readonly lightProvider: string | null;
  readonly lightModel: string | null;
  readonly heavyProvider: string | null;
  readonly heavyModel: string | null;
  readonly proactiveBackupThresholdRatio: number;
}

export const FINOPS_LIMITS = {
  maxIdLength: 128,
  maxModelLength: 160,
  maxBudgets: 500,
  maxAlerts: 1_000,
  maxRoutingPolicies: 500,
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

function parseOptionalNonNegativeNumber(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function parseOptionalNonNegativeInt(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function parseNonNegativeNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function parseRatio(value: unknown, allowZero: boolean, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  if (allowZero ? value < 0 || value > 1 : value <= 0 || value > 1) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

export function isBudgetScope(value: unknown): value is BudgetScope {
  return isOneOf(BUDGET_SCOPES, value);
}

export function isBudgetPeriod(value: unknown): value is BudgetPeriod {
  return isOneOf(BUDGET_PERIODS, value);
}

export function isBudgetAlertLevel(value: unknown): value is BudgetAlertLevel {
  return isOneOf(BUDGET_ALERT_LEVELS, value);
}

export function isRoutingMode(value: unknown): value is RoutingMode {
  return isOneOf(ROUTING_MODES, value);
}

export function parseUpsertBudgetPolicyInput(value: unknown): UpsertBudgetPolicyInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid budget policy input.");
  if (!isBudgetScope(value.scope)) throw new Error("Invalid budget scope.");
  if (!isBudgetPeriod(value.period)) throw new Error("Invalid budget period.");
  if (!isBoolean(value.hardStop)) throw new Error("Invalid hardStop flag.");
  const targetId = parseOptionalBoundedText(value.targetId, FINOPS_LIMITS.maxIdLength, "targetId");
  const normalizedTargetId = value.scope === "server" ? null : targetId;
  if (value.scope !== "server" && normalizedTargetId === null) {
    throw new Error("targetId is required for non-server budget scope.");
  }
  const maxUsd = parseOptionalNonNegativeNumber(value.maxUsd, "maxUsd");
  const maxTokens = parseOptionalNonNegativeInt(value.maxTokens, "maxTokens");
  if (maxUsd === null && maxTokens === null) {
    throw new Error("At least one of maxUsd or maxTokens must be configured.");
  }
  const warnRatio = parseRatio(value.warnRatio, false, "warnRatio");
  const overrideUntil =
    value.overrideUntil === undefined ? undefined : parseOptionalBoundedText(value.overrideUntil, 64, "overrideUntil");
  const id = value.id === undefined ? undefined : parseBoundedText(value.id, FINOPS_LIMITS.maxIdLength, "id");
  return {
    ...(id === undefined ? {} : { id }),
    scope: value.scope,
    targetId: normalizedTargetId,
    period: value.period,
    maxUsd,
    maxTokens,
    warnRatio,
    hardStop: value.hardStop,
    ...(overrideUntil === undefined ? {} : { overrideUntil }),
  };
}

export function parseDeleteBudgetPolicyInput(value: unknown): DeleteBudgetPolicyInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid delete budget input.");
  return { id: parseBoundedText(value.id, FINOPS_LIMITS.maxIdLength, "id") };
}

export function parseGrantBudgetOverrideInput(value: unknown): GrantBudgetOverrideInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid budget override input.");
  return {
    id: parseBoundedText(value.id, FINOPS_LIMITS.maxIdLength, "id"),
    overrideUntil: parseOptionalBoundedText(value.overrideUntil, 64, "overrideUntil"),
  };
}

export function parseUpsertRoutingPolicyInput(value: unknown): UpsertRoutingPolicyInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid routing policy input.");
  if (!isRoutingMode(value.mode)) throw new Error("Invalid routing mode.");
  return {
    agentId: parseBoundedText(value.agentId, FINOPS_LIMITS.maxIdLength, "agentId"),
    mode: value.mode,
    lightProvider: parseOptionalBoundedText(value.lightProvider, FINOPS_LIMITS.maxIdLength, "lightProvider"),
    lightModel: parseOptionalBoundedText(value.lightModel, FINOPS_LIMITS.maxModelLength, "lightModel"),
    heavyProvider: parseOptionalBoundedText(value.heavyProvider, FINOPS_LIMITS.maxIdLength, "heavyProvider"),
    heavyModel: parseOptionalBoundedText(value.heavyModel, FINOPS_LIMITS.maxModelLength, "heavyModel"),
    proactiveBackupThresholdRatio: parseRatio(
      value.proactiveBackupThresholdRatio,
      true,
      "proactiveBackupThresholdRatio",
    ),
  };
}

export function decodeBudgetPolicy(value: unknown): BudgetPolicy {
  if (!isDynamicRecord(value)) throw new Error("Invalid budget policy.");
  if (!isBudgetScope(value.scope)) throw new Error("Invalid budget scope.");
  if (!isBudgetPeriod(value.period)) throw new Error("Invalid budget period.");
  if (!isBoolean(value.hardStop)) throw new Error("Invalid hardStop flag.");
  return {
    id: parseBoundedText(value.id, FINOPS_LIMITS.maxIdLength, "id"),
    scope: value.scope,
    targetId: parseOptionalBoundedText(value.targetId, FINOPS_LIMITS.maxIdLength, "targetId"),
    period: value.period,
    maxUsd: parseOptionalNonNegativeNumber(value.maxUsd, "maxUsd"),
    maxTokens: parseOptionalNonNegativeInt(value.maxTokens, "maxTokens"),
    warnRatio: parseRatio(value.warnRatio, false, "warnRatio"),
    hardStop: value.hardStop,
    overrideUntil: parseOptionalBoundedText(value.overrideUntil, 64, "overrideUntil"),
    updatedAt: parseBoundedText(value.updatedAt, 64, "updatedAt"),
  };
}

export function decodeBudgetAlert(value: unknown): BudgetAlert {
  if (!isDynamicRecord(value)) throw new Error("Invalid budget alert.");
  if (!isBudgetAlertLevel(value.level)) throw new Error("Invalid budget alert level.");
  return {
    id: parseBoundedText(value.id, FINOPS_LIMITS.maxIdLength, "id"),
    policyId: parseBoundedText(value.policyId, FINOPS_LIMITS.maxIdLength, "policyId"),
    level: value.level,
    periodKey: parseBoundedText(value.periodKey, 32, "periodKey"),
    spendUsd: parseNonNegativeNumber(value.spendUsd, "spendUsd"),
    spendTokens: parseNonNegativeNumber(value.spendTokens, "spendTokens"),
    triggeredAt: parseBoundedText(value.triggeredAt, 64, "triggeredAt"),
  };
}

export function decodeRoutingPolicy(value: unknown): RoutingPolicy {
  if (!isDynamicRecord(value)) throw new Error("Invalid routing policy.");
  if (!isRoutingMode(value.mode)) throw new Error("Invalid routing mode.");
  return {
    agentId: parseBoundedText(value.agentId, FINOPS_LIMITS.maxIdLength, "agentId"),
    mode: value.mode,
    lightProvider: parseOptionalBoundedText(value.lightProvider, FINOPS_LIMITS.maxIdLength, "lightProvider"),
    lightModel: parseOptionalBoundedText(value.lightModel, FINOPS_LIMITS.maxModelLength, "lightModel"),
    heavyProvider: parseOptionalBoundedText(value.heavyProvider, FINOPS_LIMITS.maxIdLength, "heavyProvider"),
    heavyModel: parseOptionalBoundedText(value.heavyModel, FINOPS_LIMITS.maxModelLength, "heavyModel"),
    proactiveBackupThresholdRatio: parseRatio(
      value.proactiveBackupThresholdRatio,
      true,
      "proactiveBackupThresholdRatio",
    ),
    updatedAt: parseBoundedText(value.updatedAt, 64, "updatedAt"),
  };
}

export function decodeFinOpsSnapshot(value: unknown): FinOpsSnapshot {
  if (
    !isDynamicRecord(value) ||
    !Array.isArray(value.budgets) ||
    !Array.isArray(value.alerts) ||
    !Array.isArray(value.routingPolicies)
  ) {
    throw new Error("Invalid FinOps snapshot.");
  }
  return {
    budgets: value.budgets.map(decodeBudgetPolicy),
    alerts: value.alerts.map(decodeBudgetAlert),
    routingPolicies: value.routingPolicies.map(decodeRoutingPolicy),
  };
}
