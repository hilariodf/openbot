// @vitest-environment node

import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { buildBranchTree, resolveNativeBranchFork } from "./native-branch-fork";

describe("native-branch-fork", () => {
  it("uses native Claude fork when provider is claude and session exists", async () => {
    const result = await Effect.runPromise(
      resolveNativeBranchFork({
        provider: "claude",
        sessionId: "claude-sess-1",
        upToMessageId: "msg-42",
        forkClaude: async ({ sourceSessionId, upToMessageId }) => {
          expect(sourceSessionId).toBe("claude-sess-1");
          expect(upToMessageId).toBe("msg-42");
          return "claude-sess-forked";
        },
      }),
    );

    expect(result).toEqual({
      mode: "native_fork",
      forkedSessionId: "claude-sess-forked",
    });
  });

  it("uses native Codex fork when provider is codex and session exists", async () => {
    const result = await Effect.runPromise(
      resolveNativeBranchFork({
        provider: "codex",
        sessionId: "codex-thread-1",
        upToTurnId: "turn-9",
        forkCodex: async ({ threadId, turnId }) => {
          expect(threadId).toBe("codex-thread-1");
          expect(turnId).toBe("turn-9");
          return "codex-thread-forked";
        },
      }),
    );

    expect(result).toEqual({
      mode: "native_fork",
      forkedSessionId: "codex-thread-forked",
    });
  });

  it("falls back cleanly to transcript_handoff when native session is missing or expired", async () => {
    const missingSession = await Effect.runPromise(
      resolveNativeBranchFork({
        provider: "claude",
        sessionId: null,
        upToMessageId: "msg-1",
        forkClaude: async () => "should-not-run",
      }),
    );
    expect(missingSession.mode).toBe("transcript_handoff");
    expect(missingSession.forkedSessionId).toBeNull();

    const expiredClaude = await Effect.runPromise(
      resolveNativeBranchFork({
        provider: "claude",
        sessionId: "expired-claude",
        upToMessageId: "msg-10",
        forkClaude: async () => {
          throw new Error("ENOENT: session file expired");
        },
      }),
    );
    expect(expiredClaude.mode).toBe("transcript_handoff");
    expect(expiredClaude.forkedSessionId).toBeNull();
    expect(expiredClaude.reason).toContain("expired");

    const expiredCodex = await Effect.runPromise(
      resolveNativeBranchFork({
        provider: "codex",
        sessionId: "expired-codex",
        upToTurnId: "turn-2",
        forkCodex: async () => {
          throw new Error("thread not found");
        },
      }),
    );
    expect(expiredCodex.mode).toBe("transcript_handoff");
    expect(expiredCodex.forkedSessionId).toBeNull();
    expect(expiredCodex.reason).toContain("thread not found");
  });

  it("builds a parent-to-children branch tree from thread records", () => {
    const tree = buildBranchTree([
      {
        taskId: "t-root",
        threadId: "th-root",
        title: "Main thread",
        branch: null,
      },
      {
        taskId: "t-child-a",
        threadId: "th-child-a",
        title: "Branch A",
        branch: { sourceThreadId: "th-root", sourceMessageId: "m-1", throughMessageId: "m-2" },
      },
      {
        taskId: "t-child-b",
        threadId: "th-child-b",
        title: "Branch B",
        branch: { sourceThreadId: "th-child-a", sourceMessageId: "m-3", throughMessageId: "m-4" },
      },
    ]);

    expect(tree).toHaveLength(1);
    expect(tree[0]?.threadId).toBe("th-root");
    expect(tree[0]?.children.map((node) => node.threadId)).toEqual(["th-child-a"]);
    expect(tree[0]?.children[0]?.children.map((node) => node.threadId)).toEqual(["th-child-b"]);
  });
});
