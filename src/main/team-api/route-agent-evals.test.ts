// @vitest-environment node

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { AGENT_EVALS_CAPABILITY, AGENT_EVALS_ROUTES } from "@openbot/contracts/team-protocol/agent-evals-v1";
import { afterEach, describe, expect, it } from "vitest";
import { EvalStore } from "../../backend/agent/eval-store";
import { openHarnessDatabase } from "../../backend/migration-harness";
import { migrateOpenBotDatabase } from "../../backend/openbot-database-schema";
import { HttpError } from "./http-error";
import type { TeamApiRequestContext } from "./request-context";
import { routeAgentEvals } from "./route-agent-evals";

const connections: DatabaseSync[] = [];
afterEach(() => {
  for (const db of connections.splice(0)) db.close();
});

function createStore(): EvalStore {
  const db = openHarnessDatabase();
  connections.push(db);
  db.exec("PRAGMA foreign_keys = ON;");
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return new EvalStore({ connection: db });
}

async function dispatchRoute(
  store: EvalStore,
  pathname: string,
  body: unknown,
  role: "owner" | "admin" | "member",
  capabilities: ReadonlySet<string> = new Set([AGENT_EVALS_CAPABILITY]),
): Promise<{ status: number; payload: unknown }> {
  let caught: unknown = null;
  let result: { status: number; payload: unknown } = { status: 404, payload: null };

  const handler = async (request: IncomingMessage, response: ServerResponse) => {
    const context: TeamApiRequestContext = {
      request,
      response,
      method: request.method ?? "POST",
      url: new URL(request.url ?? "/", "http://127.0.0.1"),
      protocol: 10,
      capabilities: new Set(capabilities),
      member: {
        id: "m-1",
        username: "user",
        email: null,
        name: "User",
        role,
        disabled: false,
        createdAt: "2026-12-24T00:00:00.000Z",
        avatarUrl: null,
      },
      token: "tok-test",
      sessionId: "sess-1",
      sessionExpiresAt: "2027-01-01T00:00:00.000Z",
      fromChrome: false,
      sentMessage: () => undefined,
      agentLevel: () => "chat",
      json: (status, payload) => {
        result = { status, payload };
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(payload));
        return "handled";
      },
      empty: (status) => {
        result = { status, payload: null };
        response.writeHead(status);
        response.end();
        return "handled";
      },
    };
    try {
      const outcome = await routeAgentEvals(context, store, {
        executeCase: async () => ({ output: "ok", toolCalls: [], latencyMs: 15, costUsd: 0.001 }),
      });
      if (outcome !== "handled") {
        response.writeHead(404);
        response.end();
      }
    } catch (error) {
      caught = error;
      const status = error instanceof HttpError ? error.status : 500;
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : "error" }));
    }
  };

  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP address");
    const port: number = (address satisfies AddressInfo).port;
    await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
  if (caught !== null) throw caught;
  return result;
}

describe("routeAgentEvals", () => {
  it("allows owner/admin to create suite, add case, run evals, and delete suite", async () => {
    const store = createStore();
    const suite = await dispatchRoute(
      store,
      AGENT_EVALS_ROUTES.upsertSuite,
      { name: "Smoke", description: "Basic eval" },
      "owner",
    );
    expect(suite.status).toBe(200);
    const suiteId = isDynamicRecord(suite.payload) ? suite.payload.id : undefined;
    expect(typeof suiteId).toBe("string");

    const addedCase = await dispatchRoute(
      store,
      AGENT_EVALS_ROUTES.upsertCase,
      { suiteId, name: "Returns ok", prompt: "Return ok", assertions: { contains: ["ok"] } },
      "admin",
    );
    expect(addedCase.status).toBe(200);

    const ran = await dispatchRoute(
      store,
      AGENT_EVALS_ROUTES.runSuite,
      { suiteId, candidates: [{ provider: "claude", model: "claude-sonnet-4", promptVersionHash: "v1" }] },
      "admin",
    );
    expect(ran.status).toBe(200);

    const runs = await dispatchRoute(store, AGENT_EVALS_ROUTES.listRuns, { suiteId }, "admin");
    expect(runs.status).toBe(200);

    const deleted = await dispatchRoute(store, AGENT_EVALS_ROUTES.deleteSuite, { suiteId }, "owner");
    expect(deleted.status).toBe(200);
  });

  it("rejects member role with 403 and missing capability with 400", async () => {
    const store = createStore();
    await expect(dispatchRoute(store, AGENT_EVALS_ROUTES.listSuites, {}, "member")).rejects.toMatchObject({
      status: 403,
    });
    await expect(dispatchRoute(store, AGENT_EVALS_ROUTES.listSuites, {}, "owner", new Set())).rejects.toMatchObject({
      status: 400,
    });
  });
});
