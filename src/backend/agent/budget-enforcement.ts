import type {
  BudgetPeriod,
  BudgetPolicy,
  BudgetWarning,
  FinOpsSnapshot,
  GrantBudgetOverrideInput,
  RoutingPolicy,
  UpsertBudgetPolicyInput,
  UpsertRoutingPolicyInput,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { FinOpsStore } from "../finops-store";

export interface BudgetCheckInput {
  readonly agentId: string;
  readonly channelId?: string;
  readonly routineId?: string;
}

export interface BudgetCheckResult {
  readonly allowed: boolean;
  readonly warnings: readonly BudgetWarning[];
  readonly blockedBy?: BudgetPolicy;
}

function periodWindow(period: BudgetPeriod, now: Date): { periodKey: string; startDate: string; endDate: string } {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  if (period === "daily") {
    const date = `${year}-${month}-${day}`;
    return { periodKey: date, startDate: date, endDate: date };
  }
  const lastDay = new Date(Date.UTC(year, now.getUTCMonth() + 1, 0)).getUTCDate();
  const monthKey = `${year}-${month}`;
  return {
    periodKey: monthKey,
    startDate: `${monthKey}-01`,
    endDate: `${monthKey}-${String(lastDay).padStart(2, "0")}`,
  };
}

function policyMatches(policy: BudgetPolicy, input: BudgetCheckInput): boolean {
  switch (policy.scope) {
    case "server":
      return true;
    case "agent":
      return policy.targetId === input.agentId;
    case "channel":
      return input.channelId !== undefined && policy.targetId === input.channelId;
    case "routine":
      return input.routineId !== undefined && policy.targetId === input.routineId;
  }
}

function highestUtilizationRatio(policy: BudgetPolicy, spendUsd: number, spendTokens: number): number {
  let maxRatio = 0;
  if (policy.maxUsd !== null && policy.maxUsd > 0) {
    maxRatio = Math.max(maxRatio, spendUsd / policy.maxUsd);
  }
  if (policy.maxTokens !== null && policy.maxTokens > 0) {
    maxRatio = Math.max(maxRatio, spendTokens / policy.maxTokens);
  }
  return maxRatio;
}

function overrideActive(policy: BudgetPolicy, nowMs: number): boolean {
  if (policy.overrideUntil === null) return false;
  const expiresAt = Date.parse(policy.overrideUntil);
  return Number.isFinite(expiresAt) && expiresAt > nowMs;
}

export class BudgetEnforcementService {
  readonly #store: FinOpsStore;
  readonly #now: () => Date;

  constructor(store: FinOpsStore, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#now = now;
  }

  checkBudgetBeforeTurnSync(input: BudgetCheckInput): BudgetCheckResult {
    const now = this.#now();
    const nowMs = now.getTime();
    const warnings: BudgetWarning[] = [];
    let blockedBy: BudgetPolicy | undefined;

    for (const policy of this.#store.listBudgetPolicies()) {
      if (!policyMatches(policy, input)) continue;
      const window = periodWindow(policy.period, now);
      const spend = this.#store.readSpend({
        scope: policy.scope,
        targetId: policy.targetId,
        period: policy.period,
        startDate: window.startDate,
        endDate: window.endDate,
      });
      const ratio = highestUtilizationRatio(policy, spend.usd, spend.tokens);

      if (ratio >= 1) {
        this.#store.recordAlertIfAbsent({
          policyId: policy.id,
          level: "hard_stop",
          periodKey: window.periodKey,
          spendUsd: spend.usd,
          spendTokens: spend.tokens,
        });
        warnings.push({
          policyId: policy.id,
          scope: policy.scope,
          targetId: policy.targetId,
          period: policy.period,
          level: "hard_stop",
          ratio,
          spendUsd: spend.usd,
          spendTokens: spend.tokens,
        });
        if (policy.hardStop && !overrideActive(policy, nowMs) && blockedBy === undefined) {
          blockedBy = policy;
        }
      } else if (ratio >= policy.warnRatio) {
        this.#store.recordAlertIfAbsent({
          policyId: policy.id,
          level: "warn",
          periodKey: window.periodKey,
          spendUsd: spend.usd,
          spendTokens: spend.tokens,
        });
        warnings.push({
          policyId: policy.id,
          scope: policy.scope,
          targetId: policy.targetId,
          period: policy.period,
          level: "warn",
          ratio,
          spendUsd: spend.usd,
          spendTokens: spend.tokens,
        });
      }
    }

    return blockedBy ? { allowed: false, warnings, blockedBy } : { allowed: true, warnings };
  }

  readonly checkBudgetBeforeTurn = Effect.fn("BudgetEnforcementService.checkBudgetBeforeTurn")(function* (
    this: BudgetEnforcementService,
    input: BudgetCheckInput,
  ) {
    return yield* Effect.sync(() => this.checkBudgetBeforeTurnSync(input));
  });

  upsertBudgetPolicy(input: UpsertBudgetPolicyInput): BudgetPolicy {
    return this.#store.upsertBudgetPolicy(input);
  }

  deleteBudgetPolicy(id: string): boolean {
    return this.#store.deleteBudgetPolicy(id);
  }

  grantTemporaryOverride(input: GrantBudgetOverrideInput): BudgetPolicy | null {
    return this.#store.grantOverride(input);
  }

  upsertRoutingPolicy(input: UpsertRoutingPolicyInput): RoutingPolicy {
    return this.#store.upsertRoutingPolicy(input);
  }

  getRoutingPolicy(agentId: string): RoutingPolicy | null {
    return this.#store.getRoutingPolicy(agentId);
  }

  snapshot(): FinOpsSnapshot {
    return this.#store.snapshot();
  }
}
