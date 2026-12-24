import { execFile } from "node:child_process";
import { mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type {
  CreatePullRequestInput,
  CreatePullRequestResult,
  CreateThreadWorktreeInput,
  GitWorktreeInfo,
  RemoveThreadWorktreeInput,
} from "@openbot/contracts/ipc";
import { Effect, Schema } from "effect";
import { isPathInside } from "../path-containment";

const execFileAsync = promisify(execFile);

export const WORKTREES_ROOT = "~/OpenBot/Worktrees";
const GIT_MAX_BUFFER = 16 * 1024 * 1024;

export type GitWorkspaceErrorCode =
  | "invalid_input"
  | "not_git_repo"
  | "path_outside_worktree"
  | "dirty_worktree"
  | "git_failed"
  | "gh_failed";

export class GitWorkspaceError extends Schema.TaggedError<GitWorkspaceError>()("GitWorkspaceError", {
  code: Schema.Literals([
    "invalid_input",
    "not_git_repo",
    "path_outside_worktree",
    "dirty_worktree",
    "git_failed",
    "gh_failed",
  ]),
  message: Schema.String,
}) {}

export interface GhCommandResult {
  readonly available: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export interface PullRequestDeps {
  readonly runGh?: (cwd: string, args: readonly string[]) => Promise<GhCommandResult>;
}

export interface CreateThreadWorktreeOptions extends CreateThreadWorktreeInput {
  readonly worktreesRoot?: string;
}

function defaultWorktreesRoot(): string {
  return join(homedir(), "OpenBot", "Worktrees");
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr.trim() : "";
    return stderr.length > 0 ? stderr : error.message;
  }
  return String(error);
}

function errorCode(error: unknown): string | undefined {
  if (error !== null && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}

export function sanitizeGitSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/gu, "-")
    .replaceAll(/\.{2,}/gu, "-")
    .replaceAll(/^[-.]+|[-.]+$/gu, "");
  return cleaned.length > 0 ? cleaned.slice(0, 80) : fallback;
}

function validateBranchName(branchName: string): string {
  const trimmed = branchName.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith("-") ||
    trimmed.includes("..") ||
    trimmed.includes("\0") ||
    /[\s~^:?*[\\]/u.test(trimmed) ||
    trimmed.endsWith("/") ||
    trimmed.endsWith(".lock")
  ) {
    throw new GitWorkspaceError({ code: "invalid_input", message: `Invalid git branch name: ${branchName}` });
  }
  return trimmed;
}

export function execGit(cwd: string, args: readonly string[]): Effect.Effect<string, GitWorkspaceError> {
  return Effect.tryPromise({
    try: async () => {
      const { stdout } = await execFileAsync("git", [...args], {
        cwd,
        encoding: "utf8",
        maxBuffer: GIT_MAX_BUFFER,
      });
      return stdout;
    },
    catch: (error) => new GitWorkspaceError({ code: "git_failed", message: errorMessage(error) }),
  });
}

async function defaultRunGh(cwd: string, args: readonly string[]): Promise<GhCommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync("gh", [...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: GIT_MAX_BUFFER,
    });
    return { available: true, stdout, stderr };
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { available: false, stdout: "", stderr: "gh CLI not found" };
    }
    throw error;
  }
}

export const createThreadWorktree = Effect.fn("GitWorkspace.createThreadWorktree")(function* (
  input: CreateThreadWorktreeOptions,
): Effect.fn.Return<GitWorktreeInfo, GitWorkspaceError> {
  const threadSlug = sanitizeGitSegment(input.threadId, "thread");
  const branchName = validateBranchName(input.branchName ?? `openbot/thread-${threadSlug}`);
  const baseRef = input.baseRef?.trim() || "HEAD";
  if (baseRef.startsWith("-") || baseRef.includes("\0")) {
    return yield* new GitWorkspaceError({ code: "invalid_input", message: `Invalid base ref: ${baseRef}` });
  }

  const repoPath = yield* Effect.tryPromise({
    try: () => realpath(input.repoPath),
    catch: (error) => new GitWorkspaceError({ code: "not_git_repo", message: errorMessage(error) }),
  });

  const repoTopLevelRaw = yield* execGit(repoPath, ["rev-parse", "--show-toplevel"]).pipe(
    Effect.mapError((error) => new GitWorkspaceError({ code: "not_git_repo", message: error.message })),
  );
  const repoTopLevel = yield* Effect.tryPromise({
    try: () => realpath(repoTopLevelRaw.trim()),
    catch: (error) => new GitWorkspaceError({ code: "not_git_repo", message: errorMessage(error) }),
  });

  const statusOutput = yield* execGit(repoTopLevel, ["status", "--porcelain"]);
  const sourceDirty = statusOutput.trim().length > 0;
  const baseCommit = (yield* execGit(repoTopLevel, ["rev-parse", baseRef])).trim();

  const rootInput = input.worktreesRoot ?? defaultWorktreesRoot();
  yield* Effect.tryPromise({
    try: () => mkdir(rootInput, { recursive: true }),
    catch: (error) => new GitWorkspaceError({ code: "git_failed", message: errorMessage(error) }),
  });
  const worktreesRoot = yield* Effect.tryPromise({
    try: () => realpath(rootInput),
    catch: (error) => new GitWorkspaceError({ code: "git_failed", message: errorMessage(error) }),
  });

  const targetWorktreePath = resolve(worktreesRoot, `${threadSlug}-${baseCommit.slice(0, 8)}`);
  if (!isPathInside(worktreesRoot, targetWorktreePath) || targetWorktreePath === worktreesRoot) {
    return yield* new GitWorkspaceError({
      code: "path_outside_worktree",
      message: "Computed worktree path escapes worktrees root.",
    });
  }

  yield* execGit(repoTopLevel, ["worktree", "add", "-b", branchName, targetWorktreePath, baseCommit]);

  const resolvedWorktreePath = yield* Effect.tryPromise({
    try: () => realpath(targetWorktreePath),
    catch: (error) => new GitWorkspaceError({ code: "git_failed", message: errorMessage(error) }),
  });

  return {
    worktreePath: resolvedWorktreePath,
    branchName,
    baseCommit,
    sourceDirty,
  };
});

export const removeThreadWorktree = Effect.fn("GitWorkspace.removeThreadWorktree")(function* (
  input: RemoveThreadWorktreeInput,
): Effect.fn.Return<void, GitWorkspaceError> {
  const worktreePath = yield* Effect.tryPromise({
    try: () => realpath(input.worktreePath),
    catch: (error) => new GitWorkspaceError({ code: "not_git_repo", message: errorMessage(error) }),
  });

  const statusOutput = yield* execGit(worktreePath, ["status", "--porcelain"]);
  if (!input.force && statusOutput.trim().length > 0) {
    return yield* new GitWorkspaceError({
      code: "dirty_worktree",
      message: "Worktree has uncommitted changes. Pass force=true to discard and remove it.",
    });
  }

  const commonDirRaw = (yield* execGit(worktreePath, ["rev-parse", "--git-common-dir"])).trim();
  const commonDir = resolve(worktreePath, commonDirRaw);
  const mainRepoPath = dirname(commonDir);

  const args = input.force ? ["worktree", "remove", "--force", worktreePath] : ["worktree", "remove", worktreePath];
  yield* execGit(mainRepoPath, args);
});

export const createPullRequestCommand = Effect.fn("GitWorkspace.createPullRequestCommand")(function* (
  input: CreatePullRequestInput,
  deps: PullRequestDeps = {},
): Effect.fn.Return<CreatePullRequestResult, GitWorkspaceError> {
  const worktreePath = yield* Effect.tryPromise({
    try: () => realpath(input.worktreePath),
    catch: (error) => new GitWorkspaceError({ code: "not_git_repo", message: errorMessage(error) }),
  });
  const branchName = (yield* execGit(worktreePath, ["branch", "--show-current"])).trim();
  if (branchName.length === 0) {
    return yield* new GitWorkspaceError({
      code: "git_failed",
      message: "Worktree is in detached HEAD state; cannot open a pull request.",
    });
  }

  const ghArgs = ["pr", "create", "--title", input.title, "--body", input.body];
  if (input.base && input.base.trim().length > 0) {
    ghArgs.push("--base", input.base.trim());
  }

  const runGh = deps.runGh ?? defaultRunGh;
  const ghResult = yield* Effect.tryPromise({
    try: () => runGh(worktreePath, ghArgs),
    catch: (error) => new GitWorkspaceError({ code: "gh_failed", message: errorMessage(error) }),
  });

  if (!ghResult.available) {
    return {
      branchName,
      url: "",
      branchReady: true,
      message: `Branch ${branchName} is ready. Install or authenticate gh CLI to open a pull request automatically.`,
    };
  }

  const url = ghResult.stdout.trim();
  return {
    branchName,
    url,
    branchReady: false,
    message: url.length > 0 ? `Pull request created: ${url}` : `Pull request created for ${branchName}.`,
  };
});
