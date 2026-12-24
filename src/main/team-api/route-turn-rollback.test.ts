// @vitest-environment node

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TURN_ROLLBACK_CAPABILITY, TURN_ROLLBACK_ROUTES } from "@openbot/contracts/team-protocol/turn-rollback-v1";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { TurnSnapshotService } from "../../backend/agent/turn-snapshot-service";
import { HttpError } from "./http-error";
import type { TeamApiRequestContext } from "./request-context";
import { routeTurnRollback } from "./route-turn-rollback";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function dispatchRoute(
  service: TurnSnapshotService,
  pathname: string,
  body: unknown,
  role: "owner" | "admin" | "member",
  capabilities: ReadonlySet<string> = new Set([TURN_ROLLBACK_CAPABILITY]),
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
      const outcome = await routeTurnRollback(context, service);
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

describe("routeTurnRollback", () => {
  it("allows owner/admin to list, diff, and roll back a turn snapshot", async () => {
    const base = mkdtempSync(join(tmpdir(), "openbot-route-snap-"));
    tempDirs.push(base);
    const workspace = join(base, "ws");
    const snapshotsRoot = join(base, "snaps");
    mkdirSync(workspace, { recursive: true });
    mkdirSync(snapshotsRoot, { recursive: true });

    const file = join(workspace, "index.ts");
    writeFileSync(file, "const a = 1;\n", "utf8");
    const service = new TurnSnapshotService({ snapshotsRoot });
    const { snapshotId } = await Effect.runPromise(
      service.capturePreTurn({ agentId: "a1", threadId: "t1", turnId: "u1", roots: [workspace] }),
    );
    writeFileSync(file, "const a = 2;\n", "utf8");
    await Effect.runPromise(service.finalizeTurnSnapshot({ snapshotId }));

    const list = await dispatchRoute(service, TURN_ROLLBACK_ROUTES.list, { agentId: "a1" }, "admin");
    expect(list.status).toBe(200);
    const diff = await dispatchRoute(service, TURN_ROLLBACK_ROUTES.diff, { snapshotId }, "admin");
    expect(diff.status).toBe(200);
    const rollback = await dispatchRoute(service, TURN_ROLLBACK_ROUTES.rollback, { snapshotId }, "owner");
    expect(rollback.status).toBe(200);
    expect(readFileSync(file, "utf8")).toBe("const a = 1;\n");
  });

  it("rejects member role with 403 and missing capability with 400", async () => {
    const base = mkdtempSync(join(tmpdir(), "openbot-route-snap-deny-"));
    tempDirs.push(base);
    const service = new TurnSnapshotService({ snapshotsRoot: base });
    await expect(dispatchRoute(service, TURN_ROLLBACK_ROUTES.list, {}, "member")).rejects.toMatchObject({
      status: 403,
    });
    await expect(dispatchRoute(service, TURN_ROLLBACK_ROUTES.list, {}, "owner", new Set())).rejects.toMatchObject({
      status: 400,
    });
  });
});
