import { AGENT_EVAL_LIMITS } from "../ipc-agent-evals";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  empty,
  fields,
  identifier,
  list,
  type OptionalRouteCodec,
  string,
} from "./admin-wire";

export const AGENT_EVALS_CAPABILITY = "agent-evals-v1";
export const AGENT_EVALS_ROUTES = {
  listSuites: "/v1/agent-evals/suites/list",
  upsertSuite: "/v1/agent-evals/suites",
  deleteSuite: "/v1/agent-evals/suites/delete",
  listCases: "/v1/agent-evals/cases/list",
  upsertCase: "/v1/agent-evals/cases",
  listRuns: "/v1/agent-evals/runs/list",
  runSuite: "/v1/agent-evals/run",
} as const;

const nonNegativeNumber: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Invalid eval number.");
  }
  return value;
};

const assertionsWire = fields(
  {},
  {
    contains: list(string(AGENT_EVAL_LIMITS.maxNameLength), AGENT_EVAL_LIMITS.maxList),
    regex: string(512),
    jsonRequiredKeys: list(string(AGENT_EVAL_LIMITS.maxNameLength), AGENT_EVAL_LIMITS.maxList),
    expectedToolCalls: list(string(AGENT_EVAL_LIMITS.maxNameLength), AGENT_EVAL_LIMITS.maxList),
    forbiddenToolCalls: list(string(AGENT_EVAL_LIMITS.maxNameLength), AGENT_EVAL_LIMITS.maxList),
    llmJudgePrompt: string(4_000),
  },
);

const suiteWire = fields({
  id: identifier,
  name: string(AGENT_EVAL_LIMITS.maxNameLength),
  description: string(AGENT_EVAL_LIMITS.maxTextLength),
  createdAt: string(64),
  updatedAt: string(64),
});

const caseWire = fields({
  id: identifier,
  suiteId: identifier,
  name: string(AGENT_EVAL_LIMITS.maxNameLength),
  prompt: string(AGENT_EVAL_LIMITS.maxTextLength),
  fixturesJson: string(AGENT_EVAL_LIMITS.maxTextLength),
  assertions: assertionsWire,
  updatedAt: string(64),
});

const runWire = fields({
  id: identifier,
  suiteId: identifier,
  candidateProvider: identifier,
  candidateModel: string(AGENT_EVAL_LIMITS.maxNameLength),
  promptVersionHash: identifier,
  passedCases: count,
  totalCases: count,
  passRate: nonNegativeNumber,
  avgLatencyMs: nonNegativeNumber,
  totalCostUsd: nonNegativeNumber,
  createdAt: string(64),
});

const resultWire = fields({
  id: identifier,
  runId: identifier,
  caseId: identifier,
  passed: boolean,
  score: nonNegativeNumber,
  latencyMs: nonNegativeNumber,
  costUsd: nonNegativeNumber,
  outputPreview: string(AGENT_EVAL_LIMITS.maxTextLength),
  failures: list(string(AGENT_EVAL_LIMITS.maxNameLength), AGENT_EVAL_LIMITS.maxList),
});

const candidateReportWire = fields({
  id: identifier,
  suiteId: identifier,
  candidateProvider: identifier,
  candidateModel: string(AGENT_EVAL_LIMITS.maxNameLength),
  promptVersionHash: identifier,
  passedCases: count,
  totalCases: count,
  passRate: nonNegativeNumber,
  avgLatencyMs: nonNegativeNumber,
  totalCostUsd: nonNegativeNumber,
  createdAt: string(64),
  results: list(resultWire, AGENT_EVAL_LIMITS.maxList),
});

export const AGENT_EVALS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [AGENT_EVALS_ROUTES.listSuites, adminRoute(empty, list(suiteWire, AGENT_EVAL_LIMITS.maxList))],
  [
    AGENT_EVALS_ROUTES.upsertSuite,
    adminRoute(
      fields(
        {
          name: string(AGENT_EVAL_LIMITS.maxNameLength),
          description: string(AGENT_EVAL_LIMITS.maxTextLength),
        },
        { id: identifier },
      ),
      suiteWire,
    ),
  ],
  [AGENT_EVALS_ROUTES.deleteSuite, adminRoute(fields({ suiteId: identifier }), fields({ deleted: boolean }))],
  [
    AGENT_EVALS_ROUTES.listCases,
    adminRoute(fields({ suiteId: identifier }), list(caseWire, AGENT_EVAL_LIMITS.maxList)),
  ],
  [
    AGENT_EVALS_ROUTES.upsertCase,
    adminRoute(
      fields(
        {
          suiteId: identifier,
          name: string(AGENT_EVAL_LIMITS.maxNameLength),
          prompt: string(AGENT_EVAL_LIMITS.maxTextLength),
          assertions: assertionsWire,
        },
        { id: identifier, fixturesJson: string(AGENT_EVAL_LIMITS.maxTextLength) },
      ),
      caseWire,
    ),
  ],
  [AGENT_EVALS_ROUTES.listRuns, adminRoute(fields({ suiteId: identifier }), list(runWire, AGENT_EVAL_LIMITS.maxList))],
  [
    AGENT_EVALS_ROUTES.runSuite,
    adminRoute(
      fields({
        suiteId: identifier,
        candidates: list(
          fields({
            provider: identifier,
            model: string(AGENT_EVAL_LIMITS.maxNameLength),
            promptVersionHash: identifier,
          }),
          AGENT_EVAL_LIMITS.maxCandidates,
        ),
      }),
      fields({
        suiteId: identifier,
        candidates: list(candidateReportWire, AGENT_EVAL_LIMITS.maxCandidates),
      }),
    ),
  ],
]);
