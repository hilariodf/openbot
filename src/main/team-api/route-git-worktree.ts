import {
  parseApplyGitFileActionInput,
  parseCreatePullRequestInput,
  parseCreateThreadWorktreeInput,
  parseReadWorktreeDiffInput,
  parseRemoveThreadWorktreeInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { GIT_WORKTREE_CAPABILITY, GIT_WORKTREE_ROUTES } from "@openbot/contracts/team-protocol/git-worktree-v1";
import { Effect } from "effect";
import { applyFileAction, readWorktreeDiff } from "../../backend/agent-threads/git-diff-service";
import {
  createPullRequestCommand,
  createThreadWorktree,
  GitWorkspaceError,
  type PullRequestDeps,
  removeThreadWorktree,
} from "../../backend/agent-threads/git-worktree-service";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

export interface GitWorktreeRouteOptions {
  readonly enabled: boolean;
  readonly worktreesRoot?: string | undefined;
  readonly pullRequestDeps?: PullRequestDeps | undefined;
}

function parseBody<T>(parse: (value: unknown) => T, body: DynamicRecord): T {
  try {
    return parse(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid git workspace input.");
  }
}

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  if (error instanceof GitWorkspaceError) {
    const status =
      error.code === "invalid_input" || error.code === "path_outside_worktree" || error.code === "not_git_repo"
        ? 400
        : error.code === "dirty_worktree"
          ? 409
          : 500;
    return new HttpError(status, error.message);
  }
  return new HttpError(500, error instanceof Error ? error.message : "Git workspace operation failed.");
}

async function runGitEffect<T>(effect: Effect.Effect<T, GitWorkspaceError>): Promise<T> {
  try {
    return await Effect.runPromise(effect);
  } catch (error) {
    throw toHttpError(error);
  }
}

export async function routeGitWorktree(
  context: TeamApiRequestContext,
  options: GitWorktreeRouteOptions | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(GIT_WORKTREE_ROUTES).some((path) => path === url.pathname)) {
    return "unmatched";
  }
  if (!options?.enabled || !capabilities.has(GIT_WORKTREE_CAPABILITY)) {
    throw new HttpError(400, "This host does not support git worktrees and diff review.");
  }
  requireAdmin(member);
  const body = await readJson(request);

  switch (url.pathname) {
    case GIT_WORKTREE_ROUTES.create: {
      const input = parseBody(parseCreateThreadWorktreeInput, body);
      const created = await runGitEffect(
        createThreadWorktree({
          ...input,
          ...(options.worktreesRoot === undefined ? {} : { worktreesRoot: options.worktreesRoot }),
        }),
      );
      return json(200, created);
    }
    case GIT_WORKTREE_ROUTES.remove: {
      const input = parseBody(parseRemoveThreadWorktreeInput, body);
      await runGitEffect(removeThreadWorktree(input));
      return json(200, { removed: true });
    }
    case GIT_WORKTREE_ROUTES.diff: {
      const input = parseBody(parseReadWorktreeDiffInput, body);
      const snapshot = await runGitEffect(readWorktreeDiff(input.worktreePath));
      return json(200, snapshot);
    }
    case GIT_WORKTREE_ROUTES.fileAction: {
      const input = parseBody(parseApplyGitFileActionInput, body);
      await runGitEffect(applyFileAction(input));
      return json(200, { ok: true });
    }
    case GIT_WORKTREE_ROUTES.createPr: {
      const input = parseBody(parseCreatePullRequestInput, body);
      const result = await runGitEffect(createPullRequestCommand(input, options.pullRequestDeps));
      return json(200, result);
    }
    default:
      return "unmatched";
  }
}
