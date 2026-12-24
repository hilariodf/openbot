import { FEATURE_PACK_IDS, type FeaturePackId, type FeaturePackStatus } from "@openbot/contracts/feature-packs";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";

const logger = createOpenBotLogger("feature-module-registry");

export interface FeatureModuleDefinition {
  readonly id: FeaturePackId;
  start(): Effect.Effect<void>;
  stop(): Effect.Effect<void>;
}

interface RegistryEntry {
  definition: FeatureModuleDefinition | null;
  enabled: boolean;
  started: boolean;
}

export class FeatureModuleRegistry {
  readonly #entries = new Map<FeaturePackId, RegistryEntry>();

  constructor() {
    for (const id of FEATURE_PACK_IDS) {
      this.#entries.set(id, { definition: null, enabled: false, started: false });
    }
  }

  register(definition: FeatureModuleDefinition): void {
    const current = this.#entries.get(definition.id) ?? { definition: null, enabled: false, started: false };
    current.definition = definition;
    this.#entries.set(definition.id, current);
  }

  status(id: FeaturePackId): FeaturePackStatus {
    const entry = this.#entries.get(id);
    return {
      id,
      enabled: entry?.enabled ?? false,
      started: entry?.started ?? false,
    };
  }

  list(): FeaturePackStatus[] {
    return FEATURE_PACK_IDS.map((id) => this.status(id));
  }

  readonly enable = Effect.fn("FeatureModules.enable")(function* (
    this: FeatureModuleRegistry,
    id: FeaturePackId,
  ): Effect.fn.Return<FeaturePackStatus> {
    const entry = this.#entries.get(id);
    if (!entry) return { id, enabled: false, started: false };
    entry.enabled = true;
    if (!entry.started && entry.definition) {
      yield* entry.definition.start();
      entry.started = true;
      logger.info("Feature pack enabled and started.", { id });
    }
    return this.status(id);
  });

  readonly disable = Effect.fn("FeatureModules.disable")(function* (
    this: FeatureModuleRegistry,
    id: FeaturePackId,
  ): Effect.fn.Return<FeaturePackStatus> {
    const entry = this.#entries.get(id);
    if (!entry) return { id, enabled: false, started: false };
    entry.enabled = false;
    if (entry.started && entry.definition) {
      yield* entry.definition.stop();
      entry.started = false;
      logger.info("Feature pack stopped and disabled; user data preserved.", { id });
    }
    return this.status(id);
  });

  readonly stopAll = Effect.fn("FeatureModules.stopAll")(function* (
    this: FeatureModuleRegistry,
  ): Effect.fn.Return<void> {
    for (const id of FEATURE_PACK_IDS) {
      const entry = this.#entries.get(id);
      if (entry?.started && entry.definition) {
        yield* entry.definition.stop();
        entry.started = false;
      }
    }
  });
}
