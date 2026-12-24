import type { EmbeddingHostRequest, EmbeddingHostResponse } from "./embedding-host-protocol";

const DEFAULT_MODEL = "Xenova/all-MiniLM-L6-v2";

interface ParentPortLike {
  on(event: "message", listener: (event: { data: EmbeddingHostRequest }) => void): void;
  postMessage(message: EmbeddingHostResponse): void;
  start(): void;
}

function isParentPort(value: unknown): value is ParentPortLike {
  return typeof value === "object" && value !== null && "postMessage" in value && "start" in value;
}

const parentPort: ParentPortLike | undefined = isParentPort(process.parentPort) ? process.parentPort : undefined;

async function tryEmbedWithOnnx(
  _texts: readonly string[],
  model: string,
): Promise<{ ok: true; model: string; vectors: number[][] } | { ok: false; reason: string }> {
  return {
    ok: false,
    reason: `Local ONNX embedding model (${model}) is not installed; falling back to FTS5 lexical search.`,
  };
}

function handleRequest(request: EmbeddingHostRequest, reply: (response: EmbeddingHostResponse) => void): void {
  if (request.type === "ping") {
    reply({
      id: request.id,
      type: "pong",
      available: false,
      model: DEFAULT_MODEL,
      reason: "ONNX runtime model not yet installed; FTS5 fallback active.",
    });
    return;
  }

  const model = request.model ?? DEFAULT_MODEL;
  void tryEmbedWithOnnx(request.texts, model).then(
    (result) => {
      if (result.ok) {
        reply({
          id: request.id,
          type: "embed-result",
          ok: true,
          model: result.model,
          vectors: result.vectors,
        });
      } else {
        reply({
          id: request.id,
          type: "embed-result",
          ok: false,
          reason: result.reason,
        });
      }
    },
    (error) => {
      reply({
        id: request.id,
        type: "embed-result",
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      });
    },
  );
}

if (parentPort) {
  parentPort.on("message", (event) => handleRequest(event.data, (response) => parentPort.postMessage(response)));
  parentPort.start();
}
