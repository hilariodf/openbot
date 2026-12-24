import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  BudgetAlert,
  BudgetAlertLevel,
  BudgetPeriod,
  BudgetPolicy,
  BudgetScope,
  FinOpsSnapshot,
  GrantBudgetOverrideInput,
  RoutingPolicy,
  UpsertBudgetPolicyInput,
  UpsertRoutingPolicyInput,
} from "@openbot/contracts/ipc";
import {
  checkedColumn,
  databaseRow,
  databaseRows,
  optionalNumberColumn,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database/database-rows";
import { readUsageReport } from "./database/usage-report";

const BUDGET_SCOPES = ["server", "agent", "channel", "routine"] as const;
const BUDGET_PERIODS = ["daily", "monthly"] as const;
const BUDGET_ALERT_LEVELS = ["warn", "hard_stop"] as const;
const ROUTING_MODES = ["fixed", "auto"] as const;

export interface BudgetSpendQuery {
  readonly scope: BudgetScope;
  readonly targetId: string | null;
  readonly period: BudgetPeriod;
  readonly startDate: string;
  readonly endDate: string;
}

export interface BudgetSpendTotals {
  readonly usd: number;
  readonly tokens: number;
}

export interface FinOpsStoreOptions {
  readonly now?: () => Date;
  readonly spendReader?: (query: BudgetSpendQuery) => BudgetSpendTotals;
}

interface DatabaseConnectionHost {
  readonly connection: DatabaseSync;
}

function readBudgetPolicy(row: ReturnType<typeof databaseRows>[number]): BudgetPolicy {
  return {
    id: requiredStringColumn(row, "id"),
    scope: checkedColumn(row, "scope", BUDGET_SCOPES),
    targetId: optionalStringColumn(row, "target_id"),
    period: checkedColumn(row, "period", BUDGET_PERIODS),
    maxUsd: optionalNumberColumn(row, "max_usd"),
    maxTokens: optionalNumberColumn(row, "max_tokens"),
    warnRatio: requiredNumberColumn(row, "warn_ratio"),
    hardStop: requiredNumberColumn(row, "hard_stop") === 1,
    overrideUntil: optionalStringColumn(row, "override_until"),
    updatedAt: requiredStringColumn(row, "updated_at"),
  };
}

function readBudgetAlert(row: ReturnType<typeof databaseRows>[number]): BudgetAlert {
  return {
    id: requiredStringColumn(row, "id"),
    policyId: requiredStringColumn(row, "policy_id"),
    level: checkedColumn(row, "level", BUDGET_ALERT_LEVELS),
    periodKey: requiredStringColumn(row, "period_key"),
    spendUsd: requiredNumberColumn(row, "spend_usd"),
    spendTokens: requiredNumberColumn(row, "spend_tokens"),
    triggeredAt: requiredStringColumn(row, "triggered_at"),
  };
}

function readRoutingPolicy(row: ReturnType<typeof databaseRows>[number]): RoutingPolicy {
  return {
    agentId: requiredStringColumn(row, "agent_id"),
    mode: checkedColumn(row, "mode", ROUTING_MODES),
    lightProvider: optionalStringColumn(row, "light_provider"),
    lightModel: optionalStringColumn(row, "light_model"),
    heavyProvider: optionalStringColumn(row, "heavy_provider"),
    heavyModel: optionalStringColumn(row, "heavy_model"),
    proactiveBackupThresholdRatio: requiredNumberColumn(row, "proactive_backup_threshold_ratio"),
    updatedAt: requiredStringColumn(row, "updated_at"),
  };
}

export class FinOpsStore {
  readonly #database: DatabaseConnectionHost;
  readonly #now: () => Date;
  readonly #spendReader: (query: BudgetSpendQuery) => BudgetSpendTotals;

  constructor(database: DatabaseConnectionHost, options?: FinOpsStoreOptions) {
    this.#database = database;
    this.#now = options?.now ?? (() => new Date());
    this.#spendReader =
      options?.spendReader ??
      ((query) => {
        const agentId = query.scope === "agent" && query.targetId ? query.targetId : undefined;
        try {
          const report = readUsageReport(this.#database.connection, {
            startDate: query.startDate,
            endDate: query.endDate,
            timeZone: "UTC",
            ...(agentId === undefined ? {} : { agentId }),
          });
          return {
            usd: report.totals.estimatedCostUsd ?? 0,
            tokens: report.totals.processedTokens,
          };
        } catch {
          return { usd: 0, tokens: 0 };
        }
      });
  }

  readSpend(query: BudgetSpendQuery): BudgetSpendTotals {
    return this.#spendReader(query);
  }

  listBudgetPolicies(): BudgetPolicy[] {
    return databaseRows(
      this.#database.connection.prepare("SELECT * FROM budget_policies ORDER BY scope ASC, period ASC, id ASC").all(),
    ).map(readBudgetPolicy);
  }

  getBudgetPolicy(id: string): BudgetPolicy | null {
    const row = databaseRow(this.#database.connection.prepare("SELECT * FROM budget_policies WHERE id = ?").get(id));
    return row ? readBudgetPolicy(row) : null;
  }

  upsertBudgetPolicy(input: UpsertBudgetPolicyInput): BudgetPolicy {
    const id = input.id ?? `budget-${randomUUID()}`;
    const existing = this.getBudgetPolicy(id);
    const updatedAt = this.#now().toISOString();
    const overrideUntil = input.overrideUntil === undefined ? (existing?.overrideUntil ?? null) : input.overrideUntil;
    this.#database.connection
      .prepare(
        `INSERT INTO budget_policies (
          id, scope, target_id, period, max_usd, max_tokens, warn_ratio, hard_stop, override_until, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          scope = excluded.scope,
          target_id = excluded.target_id,
          period = excluded.period,
          max_usd = excluded.max_usd,
          max_tokens = excluded.max_tokens,
          warn_ratio = excluded.warn_ratio,
          hard_stop = excluded.hard_stop,
          override_until = excluded.override_until,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.scope,
        input.scope === "server" ? null : input.targetId,
        input.period,
        input.maxUsd,
        input.maxTokens,
        input.warnRatio,
        input.hardStop ? 1 : 0,
        overrideUntil,
        updatedAt,
      );
    const saved = this.getBudgetPolicy(id);
    if (!saved) throw new Error(`Failed to persist budget policy ${id}.`);
    return saved;
  }

  deleteBudgetPolicy(id: string): boolean {
    const result = this.#database.connection.prepare("DELETE FROM budget_policies WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  grantOverride(input: GrantBudgetOverrideInput): BudgetPolicy | null {
    const updatedAt = this.#now().toISOString();
    const result = this.#database.connection
      .prepare("UPDATE budget_policies SET override_until = ?, updated_at = ? WHERE id = ?")
      .run(input.overrideUntil, updatedAt, input.id);
    if (Number(result.changes) === 0) return null;
    return this.getBudgetPolicy(input.id);
  }

  recordAlertIfAbsent(input: {
    readonly policyId: string;
    readonly level: BudgetAlertLevel;
    readonly periodKey: string;
    readonly spendUsd: number;
    readonly spendTokens: number;
  }): void {
    const id = `alert-${randomUUID()}`;
    this.#database.connection
      .prepare(
        `INSERT OR IGNORE INTO budget_alerts (
          id, policy_id, level, period_key, spend_usd, spend_tokens, triggered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.policyId,
        input.level,
        input.periodKey,
        input.spendUsd,
        input.spendTokens,
        this.#now().toISOString(),
      );
  }

  listAlerts(limit = 200): BudgetAlert[] {
    return databaseRows(
      this.#database.connection.prepare("SELECT * FROM budget_alerts ORDER BY triggered_at DESC LIMIT ?").all(limit),
    ).map(readBudgetAlert);
  }

  listRoutingPolicies(): RoutingPolicy[] {
    return databaseRows(
      this.#database.connection.prepare("SELECT * FROM routing_policies ORDER BY agent_id ASC").all(),
    ).map(readRoutingPolicy);
  }

  getRoutingPolicy(agentId: string): RoutingPolicy | null {
    const row = databaseRow(
      this.#database.connection.prepare("SELECT * FROM routing_policies WHERE agent_id = ?").get(agentId),
    );
    return row ? readRoutingPolicy(row) : null;
  }

  upsertRoutingPolicy(input: UpsertRoutingPolicyInput): RoutingPolicy {
    const updatedAt = this.#now().toISOString();
    this.#database.connection
      .prepare(
        `INSERT INTO routing_policies (
          agent_id, mode, light_provider, light_model, heavy_provider, heavy_model, proactive_backup_threshold_ratio, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(agent_id) DO UPDATE SET
          mode = excluded.mode,
          light_provider = excluded.light_provider,
          light_model = excluded.light_model,
          heavy_provider = excluded.heavy_provider,
          heavy_model = excluded.heavy_model,
          proactive_backup_threshold_ratio = excluded.proactive_backup_threshold_ratio,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.agentId,
        input.mode,
        input.lightProvider,
        input.lightModel,
        input.heavyProvider,
        input.heavyModel,
        input.proactiveBackupThresholdRatio,
        updatedAt,
      );
    const saved = this.getRoutingPolicy(input.agentId);
    if (!saved) throw new Error(`Failed to persist routing policy for ${input.agentId}.`);
    return saved;
  }

  snapshot(): FinOpsSnapshot {
    return {
      budgets: this.listBudgetPolicies(),
      alerts: this.listAlerts(),
      routingPolicies: this.listRoutingPolicies(),
    };
  }
}
