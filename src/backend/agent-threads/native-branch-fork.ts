import { Effect } from "effect";

export type BranchForkMode = "native_fork" | "transcript_handoff";

export interface BranchForkResult {
  readonly mode: BranchForkMode;
  readonly forkedSessionId: string | null;
  readonly reason?: string;
}

export interface ClaudeForkParams {
  readonly sourceSessionId: string;
  readonly upToMessageId?: string | null;
  readonly title?: string;
}

export interface CodexForkParams {
  readonly threadId: string;
  readonly turnId?: string | null;
}

export interface ResolveNativeBranchForkInput {
  readonly provider: string;
  readonly sessionId: string | null;
  readonly upToMessageId?: string | null;
  readonly upToTurnId?: string | null;
  readonly title?: string;
  readonly forkClaude?: (params: ClaudeForkParams) => Promise<string | null>;
  readonly forkCodex?: (params: CodexForkParams) => Promise<string | null>;
}

export interface BranchableThreadNodeInput {
  readonly taskId: string;
  readonly threadId: string;
  readonly title: string;
  readonly branch: {
    readonly sourceThreadId: string;
    readonly sourceMessageId: string;
    readonly throughMessageId: string;
  } | null;
}

export interface BranchTreeNode extends BranchableThreadNodeInput {
  readonly children: BranchTreeNode[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const resolveNativeBranchFork = Effect.fn("Branching.resolveNativeBranchFork")(function* (
  input: ResolveNativeBranchForkInput,
): Effect.fn.Return<BranchForkResult> {
  if (!input.sessionId || input.sessionId.trim().length === 0) {
    return {
      mode: "transcript_handoff",
      forkedSessionId: null,
      reason: "Source provider session id is unavailable.",
    };
  }

  if (input.provider === "claude" && input.forkClaude) {
    const forked = yield* Effect.tryPromise({
      try: () =>
        input.forkClaude?.({
          sourceSessionId: input.sessionId ?? "",
          ...(input.upToMessageId === undefined ? {} : { upToMessageId: input.upToMessageId }),
          ...(input.title === undefined ? {} : { title: input.title }),
        }) ?? Promise.resolve(null),
      catch: (error) => errorMessage(error),
    }).pipe(
      Effect.match({
        onFailure: (reason): BranchForkResult => ({
          mode: "transcript_handoff",
          forkedSessionId: null,
          reason,
        }),
        onSuccess: (forkedSessionId): BranchForkResult =>
          forkedSessionId
            ? { mode: "native_fork", forkedSessionId }
            : {
                mode: "transcript_handoff",
                forkedSessionId: null,
                reason: "Native Claude fork returned no session id.",
              },
      }),
    );
    return forked;
  }

  if (input.provider === "codex" && input.forkCodex) {
    const forked = yield* Effect.tryPromise({
      try: () =>
        input.forkCodex?.({
          threadId: input.sessionId ?? "",
          ...(input.upToTurnId === undefined ? {} : { turnId: input.upToTurnId }),
        }) ?? Promise.resolve(null),
      catch: (error) => errorMessage(error),
    }).pipe(
      Effect.match({
        onFailure: (reason): BranchForkResult => ({
          mode: "transcript_handoff",
          forkedSessionId: null,
          reason,
        }),
        onSuccess: (forkedSessionId): BranchForkResult =>
          forkedSessionId
            ? { mode: "native_fork", forkedSessionId }
            : {
                mode: "transcript_handoff",
                forkedSessionId: null,
                reason: "Native Codex fork returned no thread id.",
              },
      }),
    );
    return forked;
  }

  return {
    mode: "transcript_handoff",
    forkedSessionId: null,
    reason: `Provider ${input.provider} uses transcript handoff for branching.`,
  };
});

export function buildBranchTree(records: readonly BranchableThreadNodeInput[]): BranchTreeNode[] {
  const nodes = new Map<string, BranchTreeNode>();
  for (const record of records) {
    nodes.set(record.threadId, { ...record, children: [] });
  }

  const roots: BranchTreeNode[] = [];
  for (const record of records) {
    const node = nodes.get(record.threadId);
    if (!node) continue;
    const parentId = record.branch?.sourceThreadId ?? null;
    const parent = parentId ? nodes.get(parentId) : undefined;
    if (parent && parent.threadId !== node.threadId) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}
