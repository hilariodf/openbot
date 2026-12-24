// @vitest-environment node

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ConversationTurnTrace } from "@openbot/contracts/ipc";
import { registerSecretValue } from "@openbot/logging";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { exportTurnTraceOtlp } from "./otlp-trace-exporter";
import { formatTraceToolLabel } from "./turn-traces";

function sampleTrace(secret: string): ConversationTurnTrace {
  return {
    startedAt: "2026-12-24T10:00:00.000Z",
    endedAt: "2026-12-24T10:00:02.000Z",
    tokens: 1200,
    cachedInput: 400,
    costUsd: 0.015,
    steps: [
      {
        id: "step-1",
        kind: "tool",
        toolName: "mcp__github__search",
        text: `Calling with key=${secret}`,
        command: `curl -H "Authorization: Bearer ${secret}" https://api.example.com`,
        startedAt: "2026-12-24T10:00:00.200Z",
        endedAt: "2026-12-24T10:00:00.500Z",
      },
    ],
  };
}

describe("otlp-trace-exporter & rawToolName (M9)", () => {
  it("exports redacted OTLP/HTTP JSON v1 spans to collector without leaking registered secrets", async () => {
    const secret = "otlp-test-secret-9876543210-abcdef";
    registerSecretValue(secret);

    let receivedBody = "";
    let receivedHeader = "";
    const server = createServer((req, res) => {
      receivedHeader = typeof req.headers["x-otlp-token"] === "string" ? req.headers["x-otlp-token"] : "";
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      req.on("end", () => {
        receivedBody = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected TCP address");
      const port: number = (address satisfies AddressInfo).port;

      await Effect.runPromise(
        exportTurnTraceOtlp(sampleTrace(secret), {
          endpointUrl: `http://127.0.0.1:${port}/v1/traces`,
          headers: { "x-otlp-token": "collector-auth" },
          serviceName: "openbot-test",
        }),
      );

      expect(receivedHeader).toBe("collector-auth");
      expect(receivedBody).toContain("resourceSpans");
      expect(receivedBody).toContain("openbot-test");
      expect(receivedBody).toContain("mcp__github__search");
      expect(receivedBody).not.toContain(secret);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("never throws when OTLP collector returns HTTP 500 or is unreachable", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(500);
      res.end("collector error");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected TCP address");
      const port: number = (address satisfies AddressInfo).port;

      await expect(
        Effect.runPromise(
          exportTurnTraceOtlp(sampleTrace("harmless-value"), {
            endpointUrl: `http://127.0.0.1:${port}/v1/traces`,
            headers: {},
          }),
        ),
      ).resolves.toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("preserves rawToolName when enabled for Trace and Steps display", () => {
    expect(formatTraceToolLabel("Search web", "mcp__brave__web_search", true)).toBe("mcp__brave__web_search");
    expect(formatTraceToolLabel("Search web", "mcp__brave__web_search", false)).toBe("Search web");
    expect(formatTraceToolLabel("Search web", undefined, true)).toBe("Search web");
  });
});
