import { GIT_FILE_ACTIONS, GIT_FILE_STATUSES, GIT_WORKSPACE_LIMITS } from "../ipc-git-workspace";
import { adminRoute, boolean, fields, identifier, list, type OptionalRouteCodec, oneOf, string } from "./admin-wire";

export const GIT_WORKTREE_CAPABILITY = "git-worktree-v1";
export const GIT_WORKTREE_ROUTES = {
  create: "/v1/git-workspace/worktrees",
  remove: "/v1/git-workspace/worktrees/remove",
  diff: "/v1/git-workspace/diff",
  fileAction: "/v1/git-workspace/file-action",
  createPr: "/v1/git-workspace/pull-request",
} as const;

const worktreeInfoWire = fields({
  worktreePath: string(GIT_WORKSPACE_LIMITS.maxPathLength),
  branchName: string(GIT_WORKSPACE_LIMITS.maxBranchLength),
  baseCommit: string(128),
  sourceDirty: boolean,
});

const diffFileWire = fields({
  path: string(GIT_WORKSPACE_LIMITS.maxPathLength),
  status: oneOf(...GIT_FILE_STATUSES),
  staged: boolean,
  unstaged: boolean,
  diff: string(GIT_WORKSPACE_LIMITS.maxDiffLength),
});

const diffSnapshotWire = fields({
  worktreePath: string(GIT_WORKSPACE_LIMITS.maxPathLength),
  branchName: string(GIT_WORKSPACE_LIMITS.maxBranchLength),
  baseCommit: string(128),
  files: list(diffFileWire, GIT_WORKSPACE_LIMITS.maxFiles),
});

const createPrResultWire = fields({
  branchName: string(GIT_WORKSPACE_LIMITS.maxBranchLength),
  url: string(GIT_WORKSPACE_LIMITS.maxPathLength),
  branchReady: boolean,
  message: string(1_000),
});

export const GIT_WORKTREE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    GIT_WORKTREE_ROUTES.create,
    adminRoute(
      fields(
        {
          repoPath: string(GIT_WORKSPACE_LIMITS.maxPathLength),
          threadId: identifier,
        },
        {
          branchName: string(GIT_WORKSPACE_LIMITS.maxBranchLength),
          baseRef: string(GIT_WORKSPACE_LIMITS.maxBranchLength),
        },
      ),
      worktreeInfoWire,
    ),
  ],
  [
    GIT_WORKTREE_ROUTES.remove,
    adminRoute(
      fields({ worktreePath: string(GIT_WORKSPACE_LIMITS.maxPathLength) }, { force: boolean }),
      fields({ removed: boolean }),
    ),
  ],
  [
    GIT_WORKTREE_ROUTES.diff,
    adminRoute(fields({ worktreePath: string(GIT_WORKSPACE_LIMITS.maxPathLength) }), diffSnapshotWire),
  ],
  [
    GIT_WORKTREE_ROUTES.fileAction,
    adminRoute(
      fields({
        worktreePath: string(GIT_WORKSPACE_LIMITS.maxPathLength),
        path: string(GIT_WORKSPACE_LIMITS.maxPathLength),
        action: oneOf(...GIT_FILE_ACTIONS),
      }),
      fields({ ok: boolean }),
    ),
  ],
  [
    GIT_WORKTREE_ROUTES.createPr,
    adminRoute(
      fields(
        {
          worktreePath: string(GIT_WORKSPACE_LIMITS.maxPathLength),
          title: string(GIT_WORKSPACE_LIMITS.maxTitleLength),
          body: string(GIT_WORKSPACE_LIMITS.maxBodyLength),
        },
        { base: string(GIT_WORKSPACE_LIMITS.maxBranchLength) },
      ),
      createPrResultWire,
    ),
  ],
]);
