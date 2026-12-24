import type { AgentModelOption, RoutingPolicy, TaskRoutingKind } from "@openbot/contracts/ipc";
import type { AgentProvider } from "../agent-client";

const LIGHT_MODEL_IDS: Partial<Record<AgentProvider, readonly string[]>> = {
  claude: ["claude-haiku-5-5"],
  codex: ["gpt-6-luna", "gpt-5.6-luna"],
};

function findBuiltInLightModel(provider: AgentProvider, models: readonly AgentModelOption[]): AgentModelOption | null {
  for (const id of LIGHT_MODEL_IDS[provider] ?? []) {
    const listed = models.find((option) => option.provider === provider && option.id === id);
    if (listed) return listed;
  }
  return null;
}

export interface TaskModelRouteInput {
  readonly agentId: string;
  readonly taskKind: TaskRoutingKind;
  readonly promptLength: number;
  readonly availableModels: readonly AgentModelOption[];
  readonly currentProvider: AgentProvider;
  readonly currentModel: string;
  readonly policy: RoutingPolicy | null;
}

export interface TaskModelRouteDecision {
  readonly provider: AgentProvider;
  readonly model: string;
  readonly reason: string;
}

const LIGHT_TASK_KINDS: ReadonlySet<TaskRoutingKind> = new Set(["routine_check", "summary", "proactive"]);
const HEAVY_TASK_KINDS: ReadonlySet<TaskRoutingKind> = new Set(["code_multifile", "deep_reasoning"]);

function findModel(
  models: readonly AgentModelOption[],
  provider: string | null,
  modelId: string | null,
): AgentModelOption | null {
  if (!provider || !modelId) return null;
  return models.find((option) => option.provider === provider && option.id === modelId) ?? null;
}

export function routeModelForTask(input: TaskModelRouteInput): TaskModelRouteDecision {
  const fallback: TaskModelRouteDecision = {
    provider: input.currentProvider,
    model: input.currentModel,
    reason: "fixed-or-default",
  };
  if (!input.policy || input.policy.mode === "fixed") {
    return fallback;
  }

  if (LIGHT_TASK_KINDS.has(input.taskKind)) {
    const configuredLight = findModel(input.availableModels, input.policy.lightProvider, input.policy.lightModel);
    if (configuredLight) {
      return {
        provider: configuredLight.provider,
        model: configuredLight.id,
        reason: `auto-light:${input.taskKind}`,
      };
    }
    const localOllama = input.availableModels.find(
      (option) => option.id.toLowerCase().includes("ollama") || option.name.toLowerCase().includes("ollama"),
    );
    if (localOllama) {
      return {
        provider: localOllama.provider,
        model: localOllama.id,
        reason: `auto-ollama:${input.taskKind}`,
      };
    }
    const builtInLight = findBuiltInLightModel(input.currentProvider, input.availableModels);
    if (builtInLight) {
      return {
        provider: builtInLight.provider,
        model: builtInLight.id,
        reason: `auto-builtin-light:${input.taskKind}`,
      };
    }
    return fallback;
  }

  if (HEAVY_TASK_KINDS.has(input.taskKind) || input.promptLength >= 24_000) {
    const configuredHeavy = findModel(input.availableModels, input.policy.heavyProvider, input.policy.heavyModel);
    if (configuredHeavy) {
      return {
        provider: configuredHeavy.provider,
        model: configuredHeavy.id,
        reason: `auto-heavy:${input.taskKind}`,
      };
    }
  }

  return fallback;
}
