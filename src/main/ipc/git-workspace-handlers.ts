import {
  decodeCreatePullRequestResult,
  decodeGitDiffSnapshot,
  decodeGitWorktreeInfo,
  parseApplyGitFileActionInput,
  parseCreatePullRequestInput,
  parseCreateThreadWorktreeInput,
  parseReadWorktreeDiffInput,
  parseRemoveThreadWorktreeInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { GIT_WORKTREE_CAPABILITY, GIT_WORKTREE_ROUTES } from "@openbot/contracts/team-protocol/git-worktree-v1";
import { Effect } from "effect";
import { applyFileAction, readWorktreeDiff } from "../../backend/agent-threads/git-diff-service";
import {
  createPullRequestCommand,
  createThreadWorktree,
  removeThreadWorktree,
} from "../../backend/agent-threads/git-worktree-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler } from "./scoped-handler";

interface GitWorkspaceRemoteServers {
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

export interface GitWorkspaceIpcDependencies {
  remoteServers: GitWorkspaceRemoteServers;
  worktreesRoot?: string | undefined;
}

function decodeRemoved(value: unknown): { removed: boolean } {
  if (!isDynamicRecord(value) || typeof value.removed !== "boolean") {
    throw new Error("Invalid remove worktree response.");
  }
  return { removed: value.removed };
}

function decodeOk(value: unknown): { ok: boolean } {
  if (!isDynamicRecord(value) || typeof value.ok !== "boolean") {
    throw new Error("Invalid git file action response.");
  }
  return { ok: value.ok };
}

export function gitWorkspaceIpcHandlers({
  remoteServers,
  worktreesRoot,
}: GitWorkspaceIpcDependencies): Pick<IpcGroupHandlers, "gitWorkspace"> {
  function remote<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    if (!remoteServers.supportsCapability(serverId, GIT_WORKTREE_CAPABILITY)) {
      throw new Error("This server does not support git worktrees and diff review.");
    }
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  return {
    gitWorkspace: {
      create: scopedHandler(parseCreateThreadWorktreeInput, {
        local: (input) =>
          Effect.runPromise(
            createThreadWorktree({
              ...input,
              ...(worktreesRoot === undefined ? {} : { worktreesRoot }),
            }),
          ),
        remote: (input, serverId) => remote(serverId, GIT_WORKTREE_ROUTES.create, decodeGitWorktreeInfo, input),
      }),
      remove: scopedHandler(parseRemoveThreadWorktreeInput, {
        local: async (input) => {
          await Effect.runPromise(removeThreadWorktree(input));
          return { removed: true };
        },
        remote: (input, serverId) => remote(serverId, GIT_WORKTREE_ROUTES.remove, decodeRemoved, input),
      }),
      diff: scopedHandler(parseReadWorktreeDiffInput, {
        local: (input) => Effect.runPromise(readWorktreeDiff(input.worktreePath)),
        remote: (input, serverId) => remote(serverId, GIT_WORKTREE_ROUTES.diff, decodeGitDiffSnapshot, input),
      }),
      fileAction: scopedHandler(parseApplyGitFileActionInput, {
        local: async (input) => {
          await Effect.runPromise(applyFileAction(input));
          return { ok: true };
        },
        remote: (input, serverId) => remote(serverId, GIT_WORKTREE_ROUTES.fileAction, decodeOk, input),
      }),
      createPr: scopedHandler(parseCreatePullRequestInput, {
        local: (input) => Effect.runPromise(createPullRequestCommand(input)),
        remote: (input, serverId) =>
          remote(serverId, GIT_WORKTREE_ROUTES.createPr, decodeCreatePullRequestResult, input),
      }),
    },
  };
}
