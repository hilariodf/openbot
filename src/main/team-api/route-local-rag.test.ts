// @vitest-environment node

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { LOCAL_RAG_CAPABILITY, LOCAL_RAG_ROUTES } from "@openbot/contracts/team-protocol/local-rag-v1";
import { afterEach, describe, expect, it } from "vitest";
import { LocalKnowledgeIndex } from "../../backend/local-knowledge-index";
import { openHarnessDatabase } from "../../backend/migration-harness";
import { migrateOpenBotDatabase } from "../../backend/openbot-database-schema";
import { HttpError } from "./http-error";
import type { TeamApiRequestContext } from "./request-context";
import { routeLocalRag } from "./route-local-rag";

const connections: DatabaseSync[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const db of connections.splice(0)) db.close();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function createIndex(): LocalKnowledgeIndex {
  const db = openHarnessDatabase();
  connections.push(db);
  db.exec("PRAGMA foreign_keys = ON;");
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return new LocalKnowledgeIndex({ connection: db });
}

async function dispatchRoute(
  localRag: LocalKnowledgeIndex,
  pathname: string,
  body: unknown,
  role: "owner" | "admin" | "member",
  capabilities: ReadonlySet<string> = new Set([LOCAL_RAG_CAPABILITY]),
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
      const outcome = await routeLocalRag(context, localRag);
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

describe("routeLocalRag", () => {
  it("allows admins to manage/index sources and allows members to search", async () => {
    const localRag = createIndex();
    const docsDir = mkdtempSync(join(tmpdir(), "openbot-rag-route-"));
    tempDirs.push(docsDir);
    writeFileSync(join(docsDir, "guide.md"), "OpenBot supports hybrid local RAG indexing.", "utf8");

    const upserted = await dispatchRoute(
      localRag,
      LOCAL_RAG_ROUTES.upsertSource,
      { scope: "server", ownerId: null, rootPath: docsDir, enabled: true },
      "admin",
    );
    expect(upserted.status).toBe(200);
    const sourceId = isDynamicRecord(upserted.payload) ? upserted.payload.sourceId : undefined;
    expect(typeof sourceId).toBe("string");

    const indexed = await dispatchRoute(localRag, LOCAL_RAG_ROUTES.indexSource, { sourceId }, "admin");
    expect(indexed.status).toBe(200);

    const search = await dispatchRoute(
      localRag,
      LOCAL_RAG_ROUTES.search,
      { agentId: "agent-1", query: "hybrid RAG", limit: 5 },
      "member",
    );
    expect(search.status).toBe(200);
    expect(isDynamicRecord(search.payload) && Array.isArray(search.payload.hits) ? search.payload.hits.length : 0).toBe(
      1,
    );

    const deleted = await dispatchRoute(localRag, LOCAL_RAG_ROUTES.deleteSource, { sourceId }, "owner");
    expect(deleted.status).toBe(200);
  });

  it("rejects member admin mutations with 403 and missing capability with 400", async () => {
    const localRag = createIndex();
    await expect(dispatchRoute(localRag, LOCAL_RAG_ROUTES.listSources, {}, "member")).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      dispatchRoute(localRag, LOCAL_RAG_ROUTES.search, { agentId: "a", query: "hi" }, "member", new Set()),
    ).rejects.toMatchObject({ status: 400 });
  });
});
