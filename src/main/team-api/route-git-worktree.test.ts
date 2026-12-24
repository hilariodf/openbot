// @vitest-environment node

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { GIT_WORKTREE_CAPABILITY, GIT_WORKTREE_ROUTES } from "@openbot/contracts/team-protocol/git-worktree-v1";
import { afterEach, describe, expect, it } from "vitest";
import { HttpError } from "./http-error";
import type { TeamApiRequestContext } from "./request-context";
import { routeGitWorktree } from "./route-git-worktree";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function initTempRepo(): { repoPath: string; worktreesRoot: string } {
  const root = mkdtempSync(join(tmpdir(), "openbot-route-git-"));
  tempDirs.push(root);
  const repoPath = join(root, "repo");
  const worktreesRoot = join(root, "worktrees");
  execFileSync("mkdir", ["-p", repoPath, worktreesRoot]);
  execFileSync("git", ["init", "-b", "main"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@openbot.local"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "OpenBot Test"], { cwd: repoPath });
  writeFileSync(join(repoPath, "index.ts"), "export const v = 1;\n", "utf8");
  execFileSync("git", ["add", "index.ts"], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
  return { repoPath, worktreesRoot };
}

async function dispatchRoute(
  pathname: string,
  body: unknown,
  role: "owner" | "admin" | "member",
  capabilities: ReadonlySet<string> = new Set([GIT_WORKTREE_CAPABILITY]),
  worktreesRoot?: string,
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
      const outcome = await routeGitWorktree(context, {
        enabled: true,
        worktreesRoot,
        pullRequestDeps: {
          runGh: async () => ({ available: false, stdout: "", stderr: "gh unavailable" }),
        },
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

describe("routeGitWorktree", () => {
  it("creates, diffs, stages, creates branch-ready PR, and removes a worktree for owner/admin", async () => {
    const { repoPath, worktreesRoot } = initTempRepo();

    const created = await dispatchRoute(
      GIT_WORKTREE_ROUTES.create,
      { repoPath, threadId: "thread-route-1" },
      "owner",
      new Set([GIT_WORKTREE_CAPABILITY]),
      worktreesRoot,
    );
    expect(created.status).toBe(200);
    const worktreePath = isDynamicRecord(created.payload) ? created.payload.worktreePath : undefined;
    expect(typeof worktreePath).toBe("string");
    if (typeof worktreePath !== "string") return;

    writeFileSync(join(worktreePath, "index.ts"), "export const v = 2;\n", "utf8");

    const diff = await dispatchRoute(GIT_WORKTREE_ROUTES.diff, { worktreePath }, "admin");
    expect(diff.status).toBe(200);
    expect(isDynamicRecord(diff.payload) && Array.isArray(diff.payload.files) ? diff.payload.files.length : 0).toBe(1);

    const stage = await dispatchRoute(
      GIT_WORKTREE_ROUTES.fileAction,
      { worktreePath, path: "index.ts", action: "stage" },
      "admin",
    );
    expect(stage.status).toBe(200);

    const pr = await dispatchRoute(
      GIT_WORKTREE_ROUTES.createPr,
      { worktreePath, title: "Update v", body: "Bump version" },
      "admin",
    );
    expect(pr.status).toBe(200);
    expect(isDynamicRecord(pr.payload) ? pr.payload.branchReady : false).toBe(true);

    const removed = await dispatchRoute(GIT_WORKTREE_ROUTES.remove, { worktreePath, force: true }, "owner");
    expect(removed.status).toBe(200);
  });

  it("rejects member role with 403 and missing capability with 400", async () => {
    await expect(dispatchRoute(GIT_WORKTREE_ROUTES.diff, { worktreePath: "/tmp" }, "member")).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      dispatchRoute(GIT_WORKTREE_ROUTES.diff, { worktreePath: "/tmp" }, "owner", new Set()),
    ).rejects.toMatchObject({
      status: 400,
    });
  });
});
