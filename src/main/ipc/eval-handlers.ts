import {
  decodeEvalCase,
  decodeEvalCases,
  decodeEvalComparisonReport,
  decodeEvalRuns,
  decodeEvalSuite,
  decodeEvalSuites,
  parseDeleteEvalSuiteInput,
  parseListEvalCasesInput,
  parseRunEvalSuiteInput,
  parseUpsertEvalCaseInput,
  parseUpsertEvalSuiteInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { AGENT_EVALS_CAPABILITY, AGENT_EVALS_ROUTES } from "@openbot/contracts/team-protocol/agent-evals-v1";
import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { Effect } from "effect";
import { type EvalRunnerDeps, runEvalSuite } from "../../backend/agent/eval-runner";
import type { EvalStore } from "../../backend/agent/eval-store";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

interface EvalRemoteServers {
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

export interface EvalIpcDependencies {
  agentEvals: EvalStore;
  evalRunnerDeps?: EvalRunnerDeps | undefined;
  remoteServers: EvalRemoteServers;
}

function decodeDeleted(value: unknown): { deleted: boolean } {
  if (!isDynamicRecord(value) || typeof value.deleted !== "boolean") {
    throw new Error("Invalid delete eval suite response.");
  }
  return { deleted: value.deleted };
}

export function evalIpcHandlers({
  agentEvals,
  evalRunnerDeps,
  remoteServers,
}: EvalIpcDependencies): Pick<IpcGroupHandlers, "agentEvals"> {
  function remote<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    if (!remoteServers.supportsCapability(serverId, AGENT_EVALS_CAPABILITY)) {
      throw new Error("This server does not support agent eval suites.");
    }
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  return {
    agentEvals: {
      listSuites: scopedQueryHandler({
        local: () => agentEvals.listSuites(),
        remote: (serverId) => remote(serverId, AGENT_EVALS_ROUTES.listSuites, decodeEvalSuites, {}),
      }),
      upsertSuite: scopedHandler(parseUpsertEvalSuiteInput, {
        local: (input) => agentEvals.upsertSuite(input),
        remote: (input, serverId) => remote(serverId, AGENT_EVALS_ROUTES.upsertSuite, decodeEvalSuite, input),
      }),
      deleteSuite: scopedHandler(parseDeleteEvalSuiteInput, {
        local: ({ suiteId }) => ({ deleted: agentEvals.deleteSuite(suiteId) }),
        remote: (input, serverId) => remote(serverId, AGENT_EVALS_ROUTES.deleteSuite, decodeDeleted, input),
      }),
      listCases: scopedHandler(parseListEvalCasesInput, {
        local: ({ suiteId }) => agentEvals.listCases(suiteId),
        remote: (input, serverId) => remote(serverId, AGENT_EVALS_ROUTES.listCases, decodeEvalCases, input),
      }),
      upsertCase: scopedHandler(parseUpsertEvalCaseInput, {
        local: (input) => agentEvals.upsertCase(input),
        remote: (input, serverId) => remote(serverId, AGENT_EVALS_ROUTES.upsertCase, decodeEvalCase, input),
      }),
      listRuns: scopedHandler(parseListEvalCasesInput, {
        local: ({ suiteId }) => agentEvals.listRuns(suiteId),
        remote: (input, serverId) => remote(serverId, AGENT_EVALS_ROUTES.listRuns, decodeEvalRuns, input),
      }),
      runSuite: scopedHandler(parseRunEvalSuiteInput, {
        local: (input) => Effect.runPromise(runEvalSuite(agentEvals, input, evalRunnerDeps)),
        remote: (input, serverId) => remote(serverId, AGENT_EVALS_ROUTES.runSuite, decodeEvalComparisonReport, input),
      }),
    },
  };
}
