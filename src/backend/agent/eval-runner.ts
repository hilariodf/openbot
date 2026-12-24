import { randomUUID } from "node:crypto";
import type {
  EvalCandidate,
  EvalCandidateReport,
  EvalCase,
  EvalCaseResult,
  EvalComparisonReport,
  RunEvalSuiteInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Schema } from "effect";
import type { EvalStore } from "./eval-store";

export class AgentEvalError extends Schema.TaggedError<AgentEvalError>()("AgentEvalError", {
  message: Schema.String,
}) {}

export interface EvalExecutionOutput {
  readonly output: string;
  readonly toolCalls: readonly string[];
  readonly latencyMs: number;
  readonly costUsd: number;
}

export interface EvalRunnerDeps {
  readonly now?: () => Date;
  readonly executeCase?: (args: { candidate: EvalCandidate; evalCase: EvalCase }) => Promise<EvalExecutionOutput>;
  readonly llmJudge?: (args: { prompt: string; output: string }) => Promise<{ passed: boolean; reason?: string }>;
}

function evaluateDeterministicAssertions(evalCase: EvalCase, execution: EvalExecutionOutput): string[] {
  const failures: string[] = [];
  const { assertions } = evalCase;

  if (assertions.contains) {
    for (const needle of assertions.contains) {
      if (!execution.output.includes(needle)) {
        failures.push(`Missing substring: ${needle}`);
      }
    }
  }

  if (assertions.regex) {
    try {
      const pattern = new RegExp(assertions.regex, "u");
      if (!pattern.test(execution.output)) {
        failures.push(`Output did not match regex: ${assertions.regex}`);
      }
    } catch {
      failures.push(`Invalid assertion regex: ${assertions.regex}`);
    }
  }

  if (assertions.jsonRequiredKeys && assertions.jsonRequiredKeys.length > 0) {
    try {
      const parsed = JSON.parse(execution.output);
      if (!isDynamicRecord(parsed)) {
        failures.push("Output JSON is not an object.");
      } else {
        for (const key of assertions.jsonRequiredKeys) {
          if (!(key in parsed)) failures.push(`Missing JSON key: ${key}`);
        }
      }
    } catch {
      failures.push("Output is not valid JSON.");
    }
  }

  if (assertions.expectedToolCalls) {
    const called = new Set(execution.toolCalls);
    for (const expectedTool of assertions.expectedToolCalls) {
      if (!called.has(expectedTool)) {
        failures.push(`Expected tool not called: ${expectedTool}`);
      }
    }
  }

  if (assertions.forbiddenToolCalls) {
    const called = new Set(execution.toolCalls);
    for (const forbiddenTool of assertions.forbiddenToolCalls) {
      if (called.has(forbiddenTool)) {
        failures.push(`Forbidden tool called: ${forbiddenTool}`);
      }
    }
  }

  return failures;
}

export const runEvalSuite = Effect.fn("Evals.runEvalSuite")(function* (
  store: EvalStore,
  input: RunEvalSuiteInput,
  deps: EvalRunnerDeps = {},
): Effect.fn.Return<EvalComparisonReport, AgentEvalError> {
  const suite = store.getSuite(input.suiteId);
  if (!suite) {
    return yield* new AgentEvalError({ message: `Eval suite not found: ${input.suiteId}` });
  }
  const cases = store.listCases(input.suiteId);
  if (cases.length === 0) {
    return yield* new AgentEvalError({ message: `Eval suite ${input.suiteId} has no cases.` });
  }

  const executeCase = deps.executeCase;
  if (!executeCase) {
    return yield* new AgentEvalError({ message: "No eval case executor is configured for this host." });
  }

  const now = deps.now ?? (() => new Date());
  const candidates: EvalCandidateReport[] = [];

  for (const candidate of input.candidates) {
    const runId = `eval-run-${randomUUID()}`;
    const results: EvalCaseResult[] = [];
    let passedCases = 0;
    let totalLatencyMs = 0;
    let totalCostUsd = 0;

    for (const evalCase of cases) {
      const execution = yield* Effect.tryPromise({
        try: () => executeCase({ candidate, evalCase }),
        catch: (error) => new AgentEvalError({ message: error instanceof Error ? error.message : String(error) }),
      });

      const failures = evaluateDeterministicAssertions(evalCase, execution);
      if (evalCase.assertions.llmJudgePrompt && deps.llmJudge) {
        const judged = yield* Effect.tryPromise({
          try: () =>
            deps.llmJudge?.({ prompt: evalCase.assertions.llmJudgePrompt ?? "", output: execution.output }) ??
            Promise.resolve({ passed: true }),
          catch: (error) => new AgentEvalError({ message: error instanceof Error ? error.message : String(error) }),
        });
        if (!judged.passed) {
          failures.push(judged.reason ?? "LLM judge marked output as failed.");
        }
      }

      const passed = failures.length === 0;
      if (passed) passedCases += 1;
      totalLatencyMs += execution.latencyMs;
      totalCostUsd += execution.costUsd;

      results.push({
        id: `eval-res-${randomUUID()}`,
        runId,
        caseId: evalCase.id,
        passed,
        score: passed ? 1 : 0,
        latencyMs: execution.latencyMs,
        costUsd: execution.costUsd,
        outputPreview: execution.output.slice(0, 1_000),
        failures,
      });
    }

    const totalCases = cases.length;
    const run: EvalCandidateReport = {
      id: runId,
      suiteId: input.suiteId,
      candidateProvider: candidate.provider,
      candidateModel: candidate.model,
      promptVersionHash: candidate.promptVersionHash,
      passedCases,
      totalCases,
      passRate: totalCases === 0 ? 0 : passedCases / totalCases,
      avgLatencyMs: totalCases === 0 ? 0 : totalLatencyMs / totalCases,
      totalCostUsd,
      createdAt: now().toISOString(),
      results,
    };

    store.saveRun(run, results);
    candidates.push(run);
  }

  return { suiteId: input.suiteId, candidates };
});
