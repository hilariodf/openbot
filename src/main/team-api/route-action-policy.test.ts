// @vitest-environment node

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { ACTION_POLICY_CAPABILITY, ACTION_POLICY_ROUTES } from "@openbot/contracts/team-protocol/action-policy-v1";
import { afterEach, describe, expect, it } from "vitest";
import { ActionPolicyStore } from "../../backend/action-policy-store";
import { ActionPolicyEngine, canonicalToolSchemaHash } from "../../backend/agent/action-policy-engine";
import { openHarnessDatabase } from "../../backend/migration-harness";
import { migrateOpenBotDatabase } from "../../backend/openbot-database-schema";
import { HttpError } from "./http-error";
import type { TeamApiRequestContext } from "./request-context";
import { routeActionPolicy } from "./route-action-policy";

const connections: DatabaseSync[] = [];
afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
});

function createEngine(): ActionPolicyEngine {
  const db = openHarnessDatabase();
  connections.push(db);
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return new ActionPolicyEngine(new ActionPolicyStore({ connection: db }));
}

async function dispatchRoute(
  engine: ActionPolicyEngine,
  pathname: string,
  body: unknown,
  role: "owner" | "admin" | "member",
  capabilities: ReadonlySet<string> = new Set([ACTION_POLICY_CAPABILITY]),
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
      const outcome = await routeActionPolicy(context, engine);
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
    if (!address || typeof address === "string") throw new Error("Expected TCP server address");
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

describe("routeActionPolicy", () => {
  it("allows owner/admin to list, upsert, delete rules and review quarantined MCP tools", async () => {
    const engine = createEngine();
    const tool = { name: "delete_repo", description: "Delete", inputSchema: { type: "object" } };
    engine.reconcileSync("gh", [tool]);

    const upsert = await dispatchRoute(
      engine,
      ACTION_POLICY_ROUTES.upsertRule,
      {
        scope: "server",
        targetId: null,
        category: "shell_destructive",
        pattern: "rm -rf*",
        decision: "deny",
        requireReviewStage: true,
      },
      "owner",
    );
    expect(upsert.status).toBe(200);

    const list = await dispatchRoute(engine, ACTION_POLICY_ROUTES.list, {}, "admin");
    expect(list.status).toBe(200);

    const review = await dispatchRoute(
      engine,
      ACTION_POLICY_ROUTES.reviewMcpTool,
      {
        serverId: "gh",
        toolName: "delete_repo",
        schemaHash: canonicalToolSchemaHash(tool),
        decision: "denied",
      },
      "admin",
    );
    expect(review.status).toBe(200);

    const id = isDynamicRecord(upsert.payload) ? upsert.payload.id : undefined;
    expect(typeof id).toBe("string");
    const del = await dispatchRoute(engine, ACTION_POLICY_ROUTES.deleteRule, { id }, "owner");
    expect(del.status).toBe(200);
    expect(del.payload).toEqual({ deleted: true });
  });

  it("rejects member role with 403", async () => {
    const engine = createEngine();
    await expect(dispatchRoute(engine, ACTION_POLICY_ROUTES.list, {}, "member")).rejects.toMatchObject({ status: 403 });
  });

  it("returns 400 when host does not advertise action-policy-v1", async () => {
    const engine = createEngine();
    await expect(dispatchRoute(engine, ACTION_POLICY_ROUTES.list, {}, "owner", new Set())).rejects.toBeInstanceOf(
      HttpError,
    );
  });
});
