import {
  decodeBudgetPolicy,
  decodeFinOpsSnapshot,
  decodeRoutingPolicy,
  parseDeleteBudgetPolicyInput,
  parseGrantBudgetOverrideInput,
  parseUpsertBudgetPolicyInput,
  parseUpsertRoutingPolicyInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { FINOPS_BUDGETS_CAPABILITY, FINOPS_BUDGETS_ROUTES } from "@openbot/contracts/team-protocol/finops-budgets-v1";
import type { Effect } from "effect";
import type { BudgetEnforcementService } from "../../backend/agent/budget-enforcement";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

interface FinOpsRemoteServers {
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

export interface FinOpsIpcDependencies {
  finops: BudgetEnforcementService;
  remoteServers: FinOpsRemoteServers;
}

function decodeDeleted(value: unknown): { deleted: boolean } {
  if (!isDynamicRecord(value) || typeof value.deleted !== "boolean") {
    throw new Error("Invalid delete budget response.");
  }
  return { deleted: value.deleted };
}

export function finopsIpcHandlers({ finops, remoteServers }: FinOpsIpcDependencies): Pick<IpcGroupHandlers, "finops"> {
  function remote<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    if (!remoteServers.supportsCapability(serverId, FINOPS_BUDGETS_CAPABILITY)) {
      throw new Error("This server does not support FinOps budgets and routing.");
    }
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  return {
    finops: {
      snapshot: scopedQueryHandler({
        local: () => finops.snapshot(),
        remote: (serverId) => remote(serverId, FINOPS_BUDGETS_ROUTES.snapshot, decodeFinOpsSnapshot, {}),
      }),
      upsertBudget: scopedHandler(parseUpsertBudgetPolicyInput, {
        local: (input) => finops.upsertBudgetPolicy(input),
        remote: (input, serverId) => remote(serverId, FINOPS_BUDGETS_ROUTES.upsertBudget, decodeBudgetPolicy, input),
      }),
      deleteBudget: scopedHandler(parseDeleteBudgetPolicyInput, {
        local: ({ id }) => ({ deleted: finops.deleteBudgetPolicy(id) }),
        remote: (input, serverId) => remote(serverId, FINOPS_BUDGETS_ROUTES.deleteBudget, decodeDeleted, input),
      }),
      grantOverride: scopedHandler(parseGrantBudgetOverrideInput, {
        local: (input) => finops.grantTemporaryOverride(input),
        remote: (input, serverId) => remote(serverId, FINOPS_BUDGETS_ROUTES.grantOverride, decodeBudgetPolicy, input),
      }),
      upsertRouting: scopedHandler(parseUpsertRoutingPolicyInput, {
        local: (input) => finops.upsertRoutingPolicy(input),
        remote: (input, serverId) => remote(serverId, FINOPS_BUDGETS_ROUTES.upsertRouting, decodeRoutingPolicy, input),
      }),
    },
  };
}
