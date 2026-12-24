// @vitest-environment node

import type { DatabaseSync } from "node:sqlite";
import type { AgentModelOption } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { FinOpsStore } from "../finops-store";
import { openHarnessDatabase } from "../migration-harness";
import { migrateOpenBotDatabase } from "../openbot-database-schema";
import { BudgetEnforcementService } from "./budget-enforcement";
import { forecastQuotaExhaustion, selectProactiveBackupModel } from "./quota-forecast";
import { routeModelForTask } from "./task-model-router";

const connections: DatabaseSync[] = [];
afterEach(() => {
  for (const db of connections.splice(0)) db.close();
});

function createFinOps(options: { now: () => Date; spend: () => { usd: number; tokens: number } }) {
  const db = openHarnessDatabase();
  connections.push(db);
  db.exec("PRAGMA foreign_keys = ON;");
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  const store = new FinOpsStore(
    { connection: db },
    {
      now: options.now,
      spendReader: () => options.spend(),
    },
  );
  return { db, store, service: new BudgetEnforcementService(store, options.now) };
}

function modelOption(provider: AgentModelOption["provider"], id: string, name = id): AgentModelOption {
  return {
    id,
    provider,
    name,
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high"],
  };
}

describe("FinOps engine", () => {
  it("emits warning at 80% and blocks next turn at 100% without interrupting active turn", async () => {
    const now = new Date("2026-12-24T12:00:00.000Z");
    let currentSpend = { usd: 8, tokens: 80_000 };
    const { service } = createFinOps({ now: () => now, spend: () => currentSpend });

    service.upsertBudgetPolicy({
      scope: "agent",
      targetId: "agent-1",
      period: "daily",
      maxUsd: 10,
      maxTokens: null,
      warnRatio: 0.8,
      hardStop: true,
    });

    const atWarn = await Effect.runPromise(service.checkBudgetBeforeTurn({ agentId: "agent-1" }));
    expect(atWarn.allowed).toBe(true);
    expect(atWarn.warnings).toHaveLength(1);
    expect(atWarn.warnings[0]?.level).toBe("warn");

    // Simulate spend crossing 100% during the active turn; active turn is unaffected,
    // and the NEXT turn check blocks cleanly.
    currentSpend = { usd: 10.5, tokens: 120_000 };
    const nextTurn = await Effect.runPromise(service.checkBudgetBeforeTurn({ agentId: "agent-1" }));
    expect(nextTurn.allowed).toBe(false);
    expect(nextTurn.blockedBy?.scope).toBe("agent");
    expect(service.snapshot().alerts.some((alert) => alert.level === "hard_stop")).toBe(true);
  });

  it("allows turns during temporary overrideUntil and blocks again once expired", async () => {
    let clock = Date.parse("2026-12-24T12:00:00.000Z");
    const { service } = createFinOps({
      now: () => new Date(clock),
      spend: () => ({ usd: 50, tokens: 500_000 }),
    });

    const policy = service.upsertBudgetPolicy({
      scope: "server",
      targetId: null,
      period: "daily",
      maxUsd: 10,
      maxTokens: null,
      warnRatio: 0.8,
      hardStop: true,
    });

    expect((await Effect.runPromise(service.checkBudgetBeforeTurn({ agentId: "agent-1" }))).allowed).toBe(false);

    service.grantTemporaryOverride({
      id: policy.id,
      overrideUntil: "2026-12-24T12:30:00.000Z",
    });

    clock = Date.parse("2026-12-24T12:15:00.000Z");
    expect((await Effect.runPromise(service.checkBudgetBeforeTurn({ agentId: "agent-1" }))).allowed).toBe(true);

    clock = Date.parse("2026-12-24T12:31:00.000Z");
    expect((await Effect.runPromise(service.checkBudgetBeforeTurn({ agentId: "agent-1" }))).allowed).toBe(false);
  });

  it("switches proactively to backup model from agent-backup-models-v1 when forecast <= threshold", () => {
    const forecast = forecastQuotaExhaustion(
      [
        { timestampMs: 0, remainingRatio: 0.42 },
        { timestampMs: 3_600_000, remainingRatio: 0.12 },
      ],
      { thresholdRatio: 0.15 },
    );
    expect(forecast.remainingRatio).toBeCloseTo(0.12, 5);
    expect(forecast.burnRatePerHour).toBeCloseTo(0.3, 5);
    expect(forecast.estimatedMinutesLeft).toBeCloseTo(24, 1);
    expect(forecast.shouldSwitchToBackup).toBe(true);

    const backup = selectProactiveBackupModel({
      forecast,
      currentProvider: "claude",
      currentModel: "claude-sonnet-4",
      backupOrder: [
        { provider: "claude", model: "claude-sonnet-4" },
        { provider: "codex", model: "gpt-5.4" },
      ],
    });
    expect(backup).toEqual({ provider: "codex", model: "gpt-5.4" });
  });

  it("routes routine_check and summary to lightModel or local ollama when mode is auto", () => {
    const models: AgentModelOption[] = [
      modelOption("claude", "claude-sonnet-4"),
      modelOption("claude", "claude-haiku-5-5"),
      modelOption("opencode", "ollama/llama3.2:latest", "Ollama Llama 3.2"),
    ];

    const routine = routeModelForTask({
      agentId: "agent-1",
      taskKind: "routine_check",
      promptLength: 120,
      availableModels: models,
      currentProvider: "claude",
      currentModel: "claude-sonnet-4",
      policy: {
        agentId: "agent-1",
        mode: "auto",
        lightProvider: "opencode",
        lightModel: "ollama/llama3.2:latest",
        heavyProvider: "claude",
        heavyModel: "claude-sonnet-4",
        proactiveBackupThresholdRatio: 0.15,
        updatedAt: "2026-12-24T00:00:00.000Z",
      },
    });
    expect(routine.provider).toBe("opencode");
    expect(routine.model).toBe("ollama/llama3.2:latest");

    const ollamaFallback = routeModelForTask({
      agentId: "agent-1",
      taskKind: "proactive",
      promptLength: 120,
      availableModels: models,
      currentProvider: "claude",
      currentModel: "claude-sonnet-4",
      policy: {
        agentId: "agent-1",
        mode: "auto",
        lightProvider: null,
        lightModel: null,
        heavyProvider: null,
        heavyModel: null,
        proactiveBackupThresholdRatio: 0.15,
        updatedAt: "2026-12-24T00:00:00.000Z",
      },
    });
    expect(ollamaFallback.provider).toBe("opencode");
    expect(ollamaFallback.model).toBe("ollama/llama3.2:latest");

    const summary = routeModelForTask({
      agentId: "agent-1",
      taskKind: "summary",
      promptLength: 400,
      availableModels: [modelOption("claude", "claude-sonnet-4"), modelOption("claude", "claude-haiku-5-5")],
      currentProvider: "claude",
      currentModel: "claude-sonnet-4",
      policy: {
        agentId: "agent-1",
        mode: "auto",
        lightProvider: null,
        lightModel: null,
        heavyProvider: null,
        heavyModel: null,
        proactiveBackupThresholdRatio: 0.15,
        updatedAt: "2026-12-24T00:00:00.000Z",
      },
    });
    expect(summary.provider).toBe("claude");
    expect(summary.model).toBe("claude-haiku-5-5");
  });

  it("respects fixed mode and never reroutes", () => {
    const routed = routeModelForTask({
      agentId: "agent-1",
      taskKind: "routine_check",
      promptLength: 100,
      availableModels: [
        modelOption("claude", "claude-sonnet-4"),
        modelOption("opencode", "ollama/llama3.2:latest", "Ollama Llama 3.2"),
      ],
      currentProvider: "claude",
      currentModel: "claude-sonnet-4",
      policy: {
        agentId: "agent-1",
        mode: "fixed",
        lightProvider: "opencode",
        lightModel: "ollama/llama3.2:latest",
        heavyProvider: "claude",
        heavyModel: "claude-sonnet-4",
        proactiveBackupThresholdRatio: 0.15,
        updatedAt: "2026-12-24T00:00:00.000Z",
      },
    });
    expect(routed.provider).toBe("claude");
    expect(routed.model).toBe("claude-sonnet-4");
  });
});
