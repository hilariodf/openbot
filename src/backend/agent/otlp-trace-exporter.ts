import { randomBytes } from "node:crypto";
import type { ConversationTurnTrace } from "@openbot/contracts/ipc";
import { createOpenBotLogger, redactText } from "@openbot/logging";
import { Effect } from "effect";

const logger = createOpenBotLogger("otlp-trace-exporter");

export interface OtlpExportConfig {
  readonly endpointUrl: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly serviceName?: string;
  readonly timeoutMs?: number;
}

interface OtlpAttribute {
  readonly key: string;
  readonly value: { readonly stringValue: string } | { readonly intValue: string } | { readonly doubleValue: number };
}

function isoToUnixNano(iso: string | null): string {
  if (!iso) return "0";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "0";
  return `${BigInt(Math.round(ms)) * 1_000_000n}`;
}

function stringAttr(key: string, value: string): OtlpAttribute {
  return { key, value: { stringValue: redactText(value) } };
}

function intAttr(key: string, value: number): OtlpAttribute {
  return { key, value: { intValue: String(Math.round(value)) } };
}

function doubleAttr(key: string, value: number): OtlpAttribute {
  return { key, value: { doubleValue: value } };
}

export function buildOtlpTracePayload(trace: ConversationTurnTrace, serviceName = "openbot") {
  const traceId = randomBytes(16).toString("hex");
  const rootSpanId = randomBytes(8).toString("hex");

  const rootSpan = {
    traceId,
    spanId: rootSpanId,
    name: "openbot.turn",
    kind: 1,
    startTimeUnixNano: isoToUnixNano(trace.startedAt),
    endTimeUnixNano: isoToUnixNano(trace.endedAt ?? trace.startedAt),
    attributes: [
      ...(trace.tokens === undefined ? [] : [intAttr("openbot.tokens", trace.tokens)]),
      ...(trace.cachedInput === undefined ? [] : [intAttr("openbot.cached_input", trace.cachedInput)]),
      ...(trace.costUsd === undefined || trace.costUsd === null ? [] : [doubleAttr("openbot.cost_usd", trace.costUsd)]),
      intAttr("openbot.step_count", trace.steps.length),
    ],
  };

  const stepSpans = trace.steps.map((step) => ({
    traceId,
    spanId: randomBytes(8).toString("hex"),
    parentSpanId: rootSpanId,
    name: redactText(step.toolName ?? step.kind),
    kind: 3,
    startTimeUnixNano: isoToUnixNano(step.startedAt),
    endTimeUnixNano: isoToUnixNano(step.endedAt ?? step.startedAt),
    status: step.failed ? { code: 2, message: redactText(step.error ?? "failed") } : { code: 1 },
    attributes: [
      stringAttr("openbot.step.id", step.id),
      stringAttr("openbot.step.kind", step.kind),
      ...(step.toolName ? [stringAttr("openbot.step.tool_name", step.toolName)] : []),
      ...(step.text ? [stringAttr("openbot.step.text", step.text)] : []),
      ...(step.command ? [stringAttr("openbot.step.command", step.command)] : []),
      ...(step.error ? [stringAttr("openbot.step.error", step.error)] : []),
    ],
  }));

  return {
    resourceSpans: [
      {
        resource: {
          attributes: [stringAttr("service.name", serviceName)],
        },
        scopeSpans: [
          {
            scope: { name: "openbot.turn-traces" },
            spans: [rootSpan, ...stepSpans],
          },
        ],
      },
    ],
  };
}

export const exportTurnTraceOtlp = Effect.fn("Observability.exportTurnTraceOtlp")(function* (
  trace: ConversationTurnTrace,
  config: OtlpExportConfig,
): Effect.fn.Return<void> {
  const endpointUrl = config.endpointUrl.trim();
  if (endpointUrl.length === 0) return;

  yield* Effect.tryPromise({
    try: async () => {
      const payload = buildOtlpTracePayload(trace, config.serviceName);
      const headers: Record<string, string> = {
        "content-type": "application/json",
        ...config.headers,
      };
      const response = await fetch(endpointUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(config.timeoutMs ?? 5_000),
      });
      if (!response.ok) {
        logger.warn("OTLP trace export returned non-OK status.", { status: response.status });
      }
    },
    catch: (error) => {
      logger.warn("OTLP trace export failed; continuing turn cleanly.", {
        reason: error instanceof Error ? error.message : String(error),
      });
    },
  }).pipe(Effect.catch(() => Effect.void));
});
