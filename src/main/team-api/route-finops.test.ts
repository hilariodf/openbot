// @vitest-environment node

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { FINOPS_BUDGETS_CAPABILITY, FINOPS_BUDGETS_ROUTES } from "@openbot/contracts/team-protocol/finops-budgets-v1";
import { afterEach, describe, expect, it } from "vitest";
import { BudgetEnforcementService } from "../../backend/agent/budget-enforcement";
import { FinOpsStore } from "../../backend/finops-store";
import { openHarnessDatabase } from "../../backend/migration-harness";
import { migrateOpenBotDatabase } from "../../backend/openbot-database-schema";
import { HttpError } from "./http-error";
import type { TeamApiRequestContext } from "./request-context";
import { routeFinOps } from "./route-finops";

const connections: DatabaseSync[] = [];
afterEach(() => {
  for (const db of connections.splice(0)) db.close();
});

function createService(): BudgetEnforcementService {
  const db = openHarnessDatabase();
  connections.push(db);
  db.exec("PRAGMA foreign_keys = ON;");
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return new BudgetEnforcementService(
    new FinOpsStore({ connection: db }, { spendReader: () => ({ usd: 0, tokens: 0 }) }),
  );
}

async function dispatchRoute(
  service: BudgetEnforcementService,
  pathname: string,
  body: unknown,
  role: "owner" | "admin" | "member",
  capabilities: ReadonlySet<string> = new Set([FINOPS_BUDGETS_CAPABILITY]),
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
      const outcome = await routeFinOps(context, service);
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

describe("routeFinOps", () => {
  it("allows owner/admin to manage budgets, overrides, and routing policies", async () => {
    const service = createService();
    const created = await dispatchRoute(
      service,
      FINOPS_BUDGETS_ROUTES.upsertBudget,
      {
        scope: "server",
        targetId: null,
        period: "daily",
        maxUsd: 20,
        maxTokens: null,
        warnRatio: 0.8,
        hardStop: true,
      },
      "owner",
    );
    expect(created.status).toBe(200);
    const id = isDynamicRecord(created.payload) ? created.payload.id : undefined;
    expect(typeof id).toBe("string");

    const override = await dispatchRoute(
      service,
      FINOPS_BUDGETS_ROUTES.grantOverride,
      { id, overrideUntil: "2026-12-25T00:00:00.000Z" },
      "admin",
    );
    expect(override.status).toBe(200);

    const routing = await dispatchRoute(
      service,
      FINOPS_BUDGETS_ROUTES.upsertRouting,
      {
        agentId: "agent-1",
        mode: "auto",
        lightProvider: "ollama",
        lightModel: "llama3.2:latest",
        heavyProvider: "claude",
        heavyModel: "claude-sonnet-4",
        proactiveBackupThresholdRatio: 0.15,
      },
      "admin",
    );
    expect(routing.status).toBe(200);

    const snap = await dispatchRoute(service, FINOPS_BUDGETS_ROUTES.snapshot, {}, "admin");
    expect(snap.status).toBe(200);

    const deleted = await dispatchRoute(service, FINOPS_BUDGETS_ROUTES.deleteBudget, { id }, "owner");
    expect(deleted.status).toBe(200);
  });

  it("rejects member role with 403 and missing capability with 400", async () => {
    const service = createService();
    await expect(dispatchRoute(service, FINOPS_BUDGETS_ROUTES.snapshot, {}, "member")).rejects.toMatchObject({
      status: 403,
    });
    await expect(dispatchRoute(service, FINOPS_BUDGETS_ROUTES.snapshot, {}, "owner", new Set())).rejects.toMatchObject({
      status: 400,
    });
  });
});
