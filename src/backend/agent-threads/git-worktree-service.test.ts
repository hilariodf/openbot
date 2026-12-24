import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Result } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { applyFileAction, readWorktreeDiff } from "./git-diff-service";
import { createPullRequestCommand, createThreadWorktree, removeThreadWorktree } from "./git-worktree-service";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initRepo(): { repoPath: string; worktreesRoot: string; baseCommit: string } {
  const root = makeTempDir("openbot-git-wt-");
  const repoPath = join(root, "repo");
  const worktreesRoot = join(root, "worktrees");
  execFileSync("mkdir", ["-p", repoPath, worktreesRoot]);
  runGit(repoPath, ["init", "-b", "main"]);
  runGit(repoPath, ["config", "user.email", "test@openbot.local"]);
  runGit(repoPath, ["config", "user.name", "OpenBot Test"]);
  writeFileSync(join(repoPath, "README.md"), "# Demo\nInitial line\n", "utf8");
  runGit(repoPath, ["add", "README.md"]);
  runGit(repoPath, ["commit", "-m", "chore: initial commit"]);
  const baseCommit = runGit(repoPath, ["rev-parse", "HEAD"]);
  return { repoPath, worktreesRoot, baseCommit };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("git-worktree-service & git-diff-service", () => {
  it("creates isolated worktree and branch per threadId without modifying main checkout", async () => {
    const { repoPath, worktreesRoot, baseCommit } = initRepo();

    const created = await Effect.runPromise(
      createThreadWorktree({
        repoPath,
        threadId: "thread-alpha",
        worktreesRoot,
      }),
    );

    expect(created.baseCommit).toBe(baseCommit);
    expect(created.sourceDirty).toBe(false);
    expect(created.branchName).toContain("thread-alpha");
    expect(created.worktreePath.startsWith(worktreesRoot)).toBe(true);

    writeFileSync(join(created.worktreePath, "README.md"), "# Demo\nUpdated in worktree\n", "utf8");
    expect(readFileSync(join(repoPath, "README.md"), "utf8")).toBe("# Demo\nInitial line\n");
    expect(runGit(repoPath, ["status", "--porcelain"])).toBe("");
    expect(runGit(created.worktreePath, ["branch", "--show-current"])).toBe(created.branchName);
  });

  it("reports sourceDirty=true when main checkout has uncommitted edits", async () => {
    const { repoPath, worktreesRoot } = initRepo();
    writeFileSync(join(repoPath, "README.md"), "# Demo\nDirty main checkout\n", "utf8");

    const created = await Effect.runPromise(
      createThreadWorktree({
        repoPath,
        threadId: "thread-dirty-source",
        worktreesRoot,
      }),
    );

    expect(created.sourceDirty).toBe(true);
    expect(readFileSync(join(repoPath, "README.md"), "utf8")).toBe("# Demo\nDirty main checkout\n");
    expect(readFileSync(join(created.worktreePath, "README.md"), "utf8")).toBe("# Demo\nInitial line\n");
  });

  it("refuses removing dirty worktree unless force=true", async () => {
    const { repoPath, worktreesRoot } = initRepo();
    const created = await Effect.runPromise(
      createThreadWorktree({
        repoPath,
        threadId: "thread-remove",
        worktreesRoot,
      }),
    );

    writeFileSync(join(created.worktreePath, "draft.txt"), "uncommitted", "utf8");

    const refused = await Effect.runPromise(
      Effect.result(removeThreadWorktree({ worktreePath: created.worktreePath })),
    );
    expect(Result.isFailure(refused)).toBe(true);
    if (Result.isFailure(refused)) {
      expect(refused.failure._tag).toBe("GitWorkspaceError");
      expect(refused.failure.code).toBe("dirty_worktree");
    }
    expect(readFileSync(join(created.worktreePath, "draft.txt"), "utf8")).toBe("uncommitted");

    await Effect.runPromise(removeThreadWorktree({ worktreePath: created.worktreePath, force: true }));
    const listed = runGit(repoPath, ["worktree", "list", "--porcelain"]);
    expect(listed).not.toContain(created.worktreePath);
  });

  it("rejects path traversal and escaping symlinks in stage/discard actions", async () => {
    const { repoPath, worktreesRoot } = initRepo();
    const outsideDir = makeTempDir("openbot-outside-");
    const outsideFile = join(outsideDir, "secret.txt");
    writeFileSync(outsideFile, "do not touch", "utf8");

    const created = await Effect.runPromise(
      createThreadWorktree({
        repoPath,
        threadId: "thread-security",
        worktreesRoot,
      }),
    );

    const traversal = await Effect.runPromise(
      Effect.result(
        applyFileAction({
          worktreePath: created.worktreePath,
          path: "../../etc/passwd",
          action: "stage",
        }),
      ),
    );
    expect(Result.isFailure(traversal)).toBe(true);
    if (Result.isFailure(traversal)) {
      expect(traversal.failure.code).toBe("path_outside_worktree");
    }

    const absAttempt = await Effect.runPromise(
      Effect.result(
        applyFileAction({
          worktreePath: created.worktreePath,
          path: outsideFile,
          action: "discard",
        }),
      ),
    );
    expect(Result.isFailure(absAttempt)).toBe(true);
    if (Result.isFailure(absAttempt)) {
      expect(absAttempt.failure.code).toBe("path_outside_worktree");
    }

    symlinkSync(outsideFile, join(created.worktreePath, "escape-link.txt"));
    const symlinkAttempt = await Effect.runPromise(
      Effect.result(
        applyFileAction({
          worktreePath: created.worktreePath,
          path: "escape-link.txt",
          action: "discard",
        }),
      ),
    );
    expect(Result.isFailure(symlinkAttempt)).toBe(true);
    if (Result.isFailure(symlinkAttempt)) {
      expect(symlinkAttempt.failure.code).toBe("path_outside_worktree");
    }
    expect(readFileSync(outsideFile, "utf8")).toBe("do not touch");
  });

  it("reads diff snapshot and supports stage, unstage, and discard actions", async () => {
    const { repoPath, worktreesRoot } = initRepo();
    const created = await Effect.runPromise(
      createThreadWorktree({
        repoPath,
        threadId: "thread-diff",
        worktreesRoot,
      }),
    );

    writeFileSync(join(created.worktreePath, "README.md"), "# Demo\nChanged line\n", "utf8");
    writeFileSync(join(created.worktreePath, "new-file.ts"), "export const ok = true;\n", "utf8");

    const beforeStage = await Effect.runPromise(readWorktreeDiff(created.worktreePath));
    expect(beforeStage.branchName).toBe(created.branchName);
    expect(beforeStage.files.map((file) => file.path)).toEqual(["README.md", "new-file.ts"]);
    expect(beforeStage.files.find((file) => file.path === "README.md")?.diff).toContain("-Initial line");
    expect(beforeStage.files.find((file) => file.path === "README.md")?.diff).toContain("+Changed line");
    expect(beforeStage.files.find((file) => file.path === "new-file.ts")?.status).toBe("untracked");

    await Effect.runPromise(
      applyFileAction({ worktreePath: created.worktreePath, path: "README.md", action: "stage" }),
    );
    const afterStage = await Effect.runPromise(readWorktreeDiff(created.worktreePath));
    expect(afterStage.files.find((file) => file.path === "README.md")?.staged).toBe(true);

    await Effect.runPromise(
      applyFileAction({ worktreePath: created.worktreePath, path: "README.md", action: "unstage" }),
    );
    const afterUnstage = await Effect.runPromise(readWorktreeDiff(created.worktreePath));
    expect(afterUnstage.files.find((file) => file.path === "README.md")?.staged).toBe(false);

    await Effect.runPromise(
      applyFileAction({ worktreePath: created.worktreePath, path: "README.md", action: "discard" }),
    );
    await Effect.runPromise(
      applyFileAction({ worktreePath: created.worktreePath, path: "new-file.ts", action: "discard" }),
    );
    const afterDiscard = await Effect.runPromise(readWorktreeDiff(created.worktreePath));
    expect(afterDiscard.files).toEqual([]);
  });

  it("returns branch-ready status when gh CLI is unavailable and PR URL when gh succeeds", async () => {
    const { repoPath, worktreesRoot } = initRepo();
    const created = await Effect.runPromise(
      createThreadWorktree({
        repoPath,
        threadId: "thread-pr",
        worktreesRoot,
      }),
    );

    const unavailable = await Effect.runPromise(
      createPullRequestCommand(
        { worktreePath: created.worktreePath, title: "Demo PR", body: "Body" },
        { runGh: async () => ({ available: false, stdout: "", stderr: "gh not found" }) },
      ),
    );
    expect(unavailable.branchReady).toBe(true);
    expect(unavailable.url).toBe("");
    expect(unavailable.branchName).toBe(created.branchName);

    const createdPr = await Effect.runPromise(
      createPullRequestCommand(
        { worktreePath: created.worktreePath, title: "Demo PR", body: "Body", base: "main" },
        { runGh: async () => ({ available: true, stdout: "https://github.com/org/repo/pull/42\n", stderr: "" }) },
      ),
    );
    expect(createdPr.branchReady).toBe(false);
    expect(createdPr.url).toBe("https://github.com/org/repo/pull/42");
  });
});
