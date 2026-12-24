import { join } from "node:path";
import { Effect } from "effect";
import { utilityProcess } from "electron";
import { type EmbeddingProvider, EmbeddingUnavailableError } from "../backend/local-knowledge-index";
import type { EmbeddingHostProcess, EmbeddingHostResponse } from "./embedding-host-protocol";

export function spawnEmbeddingHost(): EmbeddingHostProcess {
  const child = utilityProcess.fork(join(__dirname, "embedding-host.js"), [], {
    serviceName: "OpenBot embeddings",
    stdio: "ignore",
  });
  return {
    send: (request) => child.postMessage(request),
    onResponse: (listener) => {
      child.on("message", (message: EmbeddingHostResponse) => listener(message));
    },
    onExit: (listener) => {
      child.once("exit", () => listener());
    },
    kill: () => {
      child.kill();
    },
  };
}

export class IsolatedEmbeddingClient implements EmbeddingProvider {
  readonly model: string;
  readonly #spawn: () => EmbeddingHostProcess;
  #proc: EmbeddingHostProcess | null = null;
  #nextId = 1;
  readonly #pending = new Map<
    number,
    {
      resolve: (response: EmbeddingHostResponse) => void;
      reject: (error: EmbeddingUnavailableError) => void;
    }
  >();

  constructor(options: { model?: string; spawn?: () => EmbeddingHostProcess } = {}) {
    this.model = options.model ?? "Xenova/all-MiniLM-L6-v2";
    this.#spawn = options.spawn ?? spawnEmbeddingHost;
  }

  #ensureProcess(): EmbeddingHostProcess {
    if (this.#proc) return this.#proc;
    const proc = this.#spawn();
    proc.onResponse((response) => {
      const waiter = this.#pending.get(response.id);
      if (!waiter) return;
      this.#pending.delete(response.id);
      waiter.resolve(response);
    });
    proc.onExit(() => {
      this.#proc = null;
      const error = new EmbeddingUnavailableError({ reason: "Embedding host process exited." });
      for (const waiter of this.#pending.values()) waiter.reject(error);
      this.#pending.clear();
    });
    this.#proc = proc;
    return proc;
  }

  embedTexts(texts: readonly string[]): Effect.Effect<readonly Float32Array[], EmbeddingUnavailableError> {
    if (texts.length === 0) return Effect.succeed([]);
    return Effect.tryPromise({
      try: async () => {
        const proc = this.#ensureProcess();
        const id = this.#nextId;
        this.#nextId += 1;
        const response = await new Promise<EmbeddingHostResponse>((resolve, reject) => {
          this.#pending.set(id, { resolve, reject });
          proc.send({ id, type: "embed", texts, model: this.model });
        });
        if (response.type !== "embed-result" || !response.ok) {
          const reason =
            response.type === "embed-result" ? response.reason : "Unexpected response from embedding host.";
          throw new EmbeddingUnavailableError({ reason });
        }
        return response.vectors.map((vector) => new Float32Array(vector));
      },
      catch: (error) =>
        error instanceof EmbeddingUnavailableError
          ? error
          : new EmbeddingUnavailableError({ reason: error instanceof Error ? error.message : String(error) }),
    });
  }

  dispose(): void {
    this.#proc?.kill();
    this.#proc = null;
    this.#pending.clear();
  }
}
