import { lstat, readFile, realpath, unlink } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  type ApplyGitFileActionInput,
  GIT_WORKSPACE_LIMITS,
  type GitDiffFile,
  type GitDiffSnapshot,
  type GitFileStatus,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { isPathInside } from "../path-containment";
import { execGit, GitWorkspaceError } from "./git-worktree-service";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissingError(error: unknown): boolean {
  return error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT";
}

function toPosixRelative(root: string, target: string): string {
  return relative(root, target).replaceAll("\\", "/");
}

function parseStatusCode(indexStatus: string, worktreeStatus: string): GitFileStatus {
  if (indexStatus === "?" && worktreeStatus === "?") return "untracked";
  if (indexStatus === "A" || worktreeStatus === "A") return "added";
  if (indexStatus === "D" || worktreeStatus === "D") return "deleted";
  if (indexStatus === "R" || worktreeStatus === "R") return "renamed";
  return "modified";
}

async function resolveContainedParent(root: string, candidate: string): Promise<string> {
  let cursor = dirname(candidate);
  while (cursor !== dirname(cursor)) {
    try {
      return await realpath(cursor);
    } catch (error) {
      if (!isMissingError(error)) throw error;
      cursor = dirname(cursor);
    }
  }
  return root;
}

async function assertPathInsideWorktree(
  worktreeRoot: string,
  inputPath: string,
): Promise<{ candidate: string; relPath: string; exists: boolean; isSymlink: boolean }> {
  if (inputPath.length === 0 || inputPath.includes("\0") || isAbsolute(inputPath)) {
    throw new GitWorkspaceError({
      code: "path_outside_worktree",
      message: `Path must be relative and inside the worktree: ${inputPath}`,
    });
  }

  const candidate = resolve(worktreeRoot, inputPath);
  if (!isPathInside(worktreeRoot, candidate) || candidate === worktreeRoot) {
    throw new GitWorkspaceError({
      code: "path_outside_worktree",
      message: `Path escapes the worktree root: ${inputPath}`,
    });
  }

  const parentReal = await resolveContainedParent(worktreeRoot, candidate);
  if (!isPathInside(worktreeRoot, parentReal)) {
    throw new GitWorkspaceError({
      code: "path_outside_worktree",
      message: `Parent directory resolves outside the worktree: ${inputPath}`,
    });
  }

  try {
    const metadata = await lstat(candidate);
    if (metadata.isSymbolicLink()) {
      const targetReal = await realpath(candidate);
      if (!isPathInside(worktreeRoot, targetReal)) {
        throw new GitWorkspaceError({
          code: "path_outside_worktree",
          message: `Symlink points outside the worktree: ${inputPath}`,
        });
      }
      return { candidate, relPath: toPosixRelative(worktreeRoot, candidate), exists: true, isSymlink: true };
    }
    const realCandidate = await realpath(candidate);
    if (!isPathInside(worktreeRoot, realCandidate)) {
      throw new GitWorkspaceError({
        code: "path_outside_worktree",
        message: `Path resolves outside the worktree: ${inputPath}`,
      });
    }
    return {
      candidate: realCandidate,
      relPath: toPosixRelative(worktreeRoot, realCandidate),
      exists: true,
      isSymlink: false,
    };
  } catch (error) {
    if (error instanceof GitWorkspaceError) throw error;
    if (isMissingError(error)) {
      return { candidate, relPath: toPosixRelative(worktreeRoot, candidate), exists: false, isSymlink: false };
    }
    throw new GitWorkspaceError({ code: "path_outside_worktree", message: errorMessage(error) });
  }
}

async function readUntrackedDiff(worktreeRoot: string, relPath: string): Promise<string> {
  const checked = await assertPathInsideWorktree(worktreeRoot, relPath);
  if (!checked.exists || checked.isSymlink) return "";
  const buffer = await readFile(checked.candidate);
  if (buffer.includes(0)) {
    return `Binary file ${relPath} added`;
  }
  const text = buffer.toString("utf8");
  const lines = text.split(/\r?\n/u);
  const body = lines.map((line) => `+${line}`).join("\n");
  const diff = `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n${body}`;
  return diff.slice(0, GIT_WORKSPACE_LIMITS.maxDiffLength);
}

interface ParsedStatusEntry {
  readonly path: string;
  readonly indexStatus: string;
  readonly worktreeStatus: string;
}

function parsePorcelainZ(output: string): ParsedStatusEntry[] {
  const tokens = output.split("\0").filter((token) => token.length > 0);
  const entries: ParsedStatusEntry[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined || token.length < 4) continue;
    const indexStatus = token[0] ?? " ";
    const worktreeStatus = token[1] ?? " ";
    let filePath = token.slice(3);
    if (indexStatus === "R" || indexStatus === "C") {
      // git status -z puts the new path first and the old path in the next token.
      index += 1;
    }
    if (filePath.length > 0) {
      filePath = filePath.replaceAll("\\", "/");
      entries.push({ path: filePath, indexStatus, worktreeStatus });
    }
  }
  return entries;
}

export const readWorktreeDiff = Effect.fn("GitWorkspace.readWorktreeDiff")(function* (
  worktreePathInput: string,
): Effect.fn.Return<GitDiffSnapshot, GitWorkspaceError> {
  const worktreeRoot = yield* Effect.tryPromise({
    try: () => realpath(worktreePathInput),
    catch: (error) => new GitWorkspaceError({ code: "not_git_repo", message: errorMessage(error) }),
  });

  const branchName = (yield* execGit(worktreeRoot, ["branch", "--show-current"])).trim() || "HEAD";
  const baseCommit = (yield* execGit(worktreeRoot, ["rev-parse", "HEAD"])).trim();
  const statusOutput = yield* execGit(worktreeRoot, ["status", "--porcelain=v1", "-z", "-uall"]);
  const entries = parsePorcelainZ(statusOutput).slice(0, GIT_WORKSPACE_LIMITS.maxFiles);

  const files: GitDiffFile[] = [];
  for (const entry of entries) {
    const status = parseStatusCode(entry.indexStatus, entry.worktreeStatus);
    const staged = entry.indexStatus !== " " && entry.indexStatus !== "?";
    const unstaged = entry.worktreeStatus !== " ";
    const chunks: string[] = [];

    if (status === "untracked") {
      const untrackedDiff = yield* Effect.tryPromise({
        try: () => readUntrackedDiff(worktreeRoot, entry.path),
        catch: () => new GitWorkspaceError({ code: "git_failed", message: `Failed to read ${entry.path}` }),
      });
      if (untrackedDiff.length > 0) chunks.push(untrackedDiff);
    } else {
      if (staged) {
        const cached = yield* execGit(worktreeRoot, ["diff", "--cached", "--", entry.path]);
        if (cached.trim().length > 0) chunks.push(cached.trimEnd());
      }
      if (unstaged) {
        const working = yield* execGit(worktreeRoot, ["diff", "--", entry.path]);
        if (working.trim().length > 0) chunks.push(working.trimEnd());
      }
    }

    const diff = chunks.join("\n").slice(0, GIT_WORKSPACE_LIMITS.maxDiffLength);
    files.push({
      path: entry.path,
      status,
      staged,
      unstaged,
      diff,
    });
  }

  return {
    worktreePath: worktreeRoot,
    branchName,
    baseCommit,
    files,
  };
});

export const applyFileAction = Effect.fn("GitWorkspace.applyFileAction")(function* (
  input: ApplyGitFileActionInput,
): Effect.fn.Return<void, GitWorkspaceError> {
  const worktreeRoot = yield* Effect.tryPromise({
    try: () => realpath(input.worktreePath),
    catch: (error) => new GitWorkspaceError({ code: "not_git_repo", message: errorMessage(error) }),
  });

  const checked = yield* Effect.tryPromise({
    try: () => assertPathInsideWorktree(worktreeRoot, input.path),
    catch: (error) =>
      error instanceof GitWorkspaceError
        ? error
        : new GitWorkspaceError({ code: "path_outside_worktree", message: errorMessage(error) }),
  });

  if (input.action === "stage") {
    yield* execGit(worktreeRoot, ["add", "-A", "--", checked.relPath]);
    return;
  }

  if (input.action === "unstage") {
    yield* execGit(worktreeRoot, ["reset", "HEAD", "--", checked.relPath]);
    return;
  }

  const tracked = yield* Effect.tryPromise({
    try: async () => {
      try {
        await execGit(worktreeRoot, ["ls-files", "--error-unmatch", "--", checked.relPath]).pipe(Effect.runPromise);
        return true;
      } catch {
        return false;
      }
    },
    catch: (error) => new GitWorkspaceError({ code: "git_failed", message: errorMessage(error) }),
  });

  if (tracked) {
    yield* execGit(worktreeRoot, ["checkout", "--", checked.relPath]);
    return;
  }

  if (checked.exists) {
    yield* Effect.tryPromise({
      try: () => unlink(checked.candidate),
      catch: (error) => new GitWorkspaceError({ code: "git_failed", message: errorMessage(error) }),
    });
  }
});
