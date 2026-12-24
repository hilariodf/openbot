import {
  parseDeleteEvalSuiteInput,
  parseListEvalCasesInput,
  parseRunEvalSuiteInput,
  parseUpsertEvalCaseInput,
  parseUpsertEvalSuiteInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { AGENT_EVALS_CAPABILITY, AGENT_EVALS_ROUTES } from "@openbot/contracts/team-protocol/agent-evals-v1";
import { Effect } from "effect";
import { AgentEvalError, type EvalRunnerDeps, runEvalSuite } from "../../backend/agent/eval-runner";
import type { EvalStore } from "../../backend/agent/eval-store";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

function parseBody<T>(parse: (value: unknown) => T, body: DynamicRecord): T {
  try {
    return parse(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid agent evals input.");
  }
}

export async function routeAgentEvals(
  context: TeamApiRequestContext,
  store: EvalStore | undefined,
  runnerDeps?: EvalRunnerDeps,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(AGENT_EVALS_ROUTES).some((path) => path === url.pathname)) {
    return "unmatched";
  }
  if (!store || !capabilities.has(AGENT_EVALS_CAPABILITY)) {
    throw new HttpError(400, "This host does not support agent eval suites.");
  }
  requireAdmin(member);
  const body = await readJson(request);

  switch (url.pathname) {
    case AGENT_EVALS_ROUTES.listSuites:
      return json(200, store.listSuites());
    case AGENT_EVALS_ROUTES.upsertSuite:
      return json(200, store.upsertSuite(parseBody(parseUpsertEvalSuiteInput, body)));
    case AGENT_EVALS_ROUTES.deleteSuite: {
      const input = parseBody(parseDeleteEvalSuiteInput, body);
      return json(200, { deleted: store.deleteSuite(input.suiteId) });
    }
    case AGENT_EVALS_ROUTES.listCases: {
      const input = parseBody(parseListEvalCasesInput, body);
      return json(200, store.listCases(input.suiteId));
    }
    case AGENT_EVALS_ROUTES.upsertCase:
      return json(200, store.upsertCase(parseBody(parseUpsertEvalCaseInput, body)));
    case AGENT_EVALS_ROUTES.listRuns: {
      const input = parseBody(parseListEvalCasesInput, body);
      return json(200, store.listRuns(input.suiteId));
    }
    case AGENT_EVALS_ROUTES.runSuite: {
      const input = parseBody(parseRunEvalSuiteInput, body);
      try {
        const report = await Effect.runPromise(runEvalSuite(store, input, runnerDeps));
        return json(200, report);
      } catch (error) {
        if (error instanceof AgentEvalError) throw new HttpError(400, error.message);
        throw new HttpError(500, error instanceof Error ? error.message : "Eval run failed.");
      }
    }
    default:
      return "unmatched";
  }
}
