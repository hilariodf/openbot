import {
  decodeActionPolicyRule,
  decodeActionPolicySnapshot,
  decodeMcpToolApproval,
  parseDeleteActionPolicyRuleInput,
  parseReviewMcpToolInput,
  parseUpsertActionPolicyRuleInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { ACTION_POLICY_CAPABILITY, ACTION_POLICY_ROUTES } from "@openbot/contracts/team-protocol/action-policy-v1";
import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { Effect } from "effect";
import type { ActionPolicyEngine } from "../../backend/agent/action-policy-engine";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

interface ActionPolicyRemoteServers {
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

export interface ActionPolicyIpcDependencies {
  actionPolicy: ActionPolicyEngine;
  remoteServers: ActionPolicyRemoteServers;
  localActorId: () => string;
}

function decodeDeleted(value: unknown): { deleted: boolean } {
  if (!isDynamicRecord(value) || typeof value.deleted !== "boolean") {
    throw new Error("Invalid delete action policy response.");
  }
  return { deleted: value.deleted };
}

export function actionPolicyIpcHandlers({
  actionPolicy,
  remoteServers,
  localActorId,
}: ActionPolicyIpcDependencies): Pick<IpcGroupHandlers, "actionPolicy"> {
  function remote<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    if (!remoteServers.supportsCapability(serverId, ACTION_POLICY_CAPABILITY)) {
      throw new Error("This server does not support granular action policies.");
    }
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  return {
    actionPolicy: {
      list: scopedQueryHandler({
        local: () => actionPolicy.snapshot(),
        remote: (serverId) => remote(serverId, ACTION_POLICY_ROUTES.list, decodeActionPolicySnapshot, {}),
      }),
      upsertRule: scopedHandler(parseUpsertActionPolicyRuleInput, {
        local: (input) => actionPolicy.upsertRule(input),
        remote: (input, serverId) => remote(serverId, ACTION_POLICY_ROUTES.upsertRule, decodeActionPolicyRule, input),
      }),
      deleteRule: scopedHandler(parseDeleteActionPolicyRuleInput, {
        local: ({ id }) => ({ deleted: actionPolicy.deleteRule(id) }),
        remote: (input, serverId) => remote(serverId, ACTION_POLICY_ROUTES.deleteRule, decodeDeleted, input),
      }),
      reviewMcpTool: scopedHandler(parseReviewMcpToolInput, {
        local: (input) =>
          Effect.runPromise(
            actionPolicy.reviewQuarantinedTool({
              serverId: input.serverId,
              toolName: input.toolName,
              schemaHash: input.schemaHash,
              decision: input.decision,
              reviewedBy: localActorId(),
            }),
          ),
        remote: (input, serverId) => remote(serverId, ACTION_POLICY_ROUTES.reviewMcpTool, decodeMcpToolApproval, input),
      }),
    },
  };
}
