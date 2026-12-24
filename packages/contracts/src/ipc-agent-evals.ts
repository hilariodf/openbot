import { isBoolean, isDynamicRecord, isString } from "./runtime-values";

export const AGENT_EVAL_LIMITS = {
  maxIdLength: 128,
  maxNameLength: 200,
  maxTextLength: 16_000,
  maxList: 200,
  maxCandidates: 16,
} as const;

export interface EvalCaseAssertions {
  readonly contains?: readonly string[];
  readonly regex?: string;
  readonly jsonRequiredKeys?: readonly string[];
  readonly expectedToolCalls?: readonly string[];
  readonly forbiddenToolCalls?: readonly string[];
  readonly llmJudgePrompt?: string;
}

export interface EvalSuite {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EvalCase {
  readonly id: string;
  readonly suiteId: string;
  readonly name: string;
  readonly prompt: string;
  readonly fixturesJson: string;
  readonly assertions: EvalCaseAssertions;
  readonly updatedAt: string;
}

export interface EvalCandidate {
  readonly provider: string;
  readonly model: string;
  readonly promptVersionHash: string;
}

export interface EvalRun {
  readonly id: string;
  readonly suiteId: string;
  readonly candidateProvider: string;
  readonly candidateModel: string;
  readonly promptVersionHash: string;
  readonly passedCases: number;
  readonly totalCases: number;
  readonly passRate: number;
  readonly avgLatencyMs: number;
  readonly totalCostUsd: number;
  readonly createdAt: string;
}

export interface EvalCaseResult {
  readonly id: string;
  readonly runId: string;
  readonly caseId: string;
  readonly passed: boolean;
  readonly score: number;
  readonly latencyMs: number;
  readonly costUsd: number;
  readonly outputPreview: string;
  readonly failures: readonly string[];
}

export interface EvalCandidateReport extends EvalRun {
  readonly results: readonly EvalCaseResult[];
}

export interface EvalComparisonReport {
  readonly suiteId: string;
  readonly candidates: readonly EvalCandidateReport[];
}

export interface UpsertEvalSuiteInput {
  readonly id?: string;
  readonly name: string;
  readonly description: string;
}

export interface DeleteEvalSuiteInput {
  readonly suiteId: string;
}

export interface ListEvalCasesInput {
  readonly suiteId: string;
}

export interface UpsertEvalCaseInput {
  readonly id?: string;
  readonly suiteId: string;
  readonly name: string;
  readonly prompt: string;
  readonly fixturesJson?: string;
  readonly assertions: EvalCaseAssertions;
}

export interface RunEvalSuiteInput {
  readonly suiteId: string;
  readonly candidates: readonly EvalCandidate[];
}

function parseBoundedText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.trim().length === 0 || value.length > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.trim();
}

function parseRawText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.length > max) throw new Error(`Invalid ${label}.`);
  return value;
}

function parseStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > AGENT_EVAL_LIMITS.maxList) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.map((item) => parseBoundedText(item, AGENT_EVAL_LIMITS.maxNameLength, label));
}

function parseNonNegativeNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function parseNonNegativeInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

export function parseEvalCaseAssertions(value: unknown): EvalCaseAssertions {
  if (!isDynamicRecord(value)) throw new Error("Invalid eval case assertions.");
  return {
    ...(value.contains === undefined ? {} : { contains: parseStringList(value.contains, "contains") }),
    ...(value.regex === undefined ? {} : { regex: parseBoundedText(value.regex, 512, "regex") }),
    ...(value.jsonRequiredKeys === undefined
      ? {}
      : { jsonRequiredKeys: parseStringList(value.jsonRequiredKeys, "jsonRequiredKeys") }),
    ...(value.expectedToolCalls === undefined
      ? {}
      : { expectedToolCalls: parseStringList(value.expectedToolCalls, "expectedToolCalls") }),
    ...(value.forbiddenToolCalls === undefined
      ? {}
      : { forbiddenToolCalls: parseStringList(value.forbiddenToolCalls, "forbiddenToolCalls") }),
    ...(value.llmJudgePrompt === undefined
      ? {}
      : { llmJudgePrompt: parseBoundedText(value.llmJudgePrompt, 4_000, "llmJudgePrompt") }),
  };
}

export function parseUpsertEvalSuiteInput(value: unknown): UpsertEvalSuiteInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid eval suite input.");
  const id = value.id === undefined ? undefined : parseBoundedText(value.id, AGENT_EVAL_LIMITS.maxIdLength, "id");
  return {
    ...(id === undefined ? {} : { id }),
    name: parseBoundedText(value.name, AGENT_EVAL_LIMITS.maxNameLength, "name"),
    description: parseRawText(value.description, AGENT_EVAL_LIMITS.maxTextLength, "description"),
  };
}

export function parseDeleteEvalSuiteInput(value: unknown): DeleteEvalSuiteInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid delete eval suite input.");
  return { suiteId: parseBoundedText(value.suiteId, AGENT_EVAL_LIMITS.maxIdLength, "suiteId") };
}

export function parseListEvalCasesInput(value: unknown): ListEvalCasesInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid list eval cases input.");
  return { suiteId: parseBoundedText(value.suiteId, AGENT_EVAL_LIMITS.maxIdLength, "suiteId") };
}

export function parseUpsertEvalCaseInput(value: unknown): UpsertEvalCaseInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid eval case input.");
  const id = value.id === undefined ? undefined : parseBoundedText(value.id, AGENT_EVAL_LIMITS.maxIdLength, "id");
  const fixturesJson =
    value.fixturesJson === undefined
      ? undefined
      : parseRawText(value.fixturesJson, AGENT_EVAL_LIMITS.maxTextLength, "fixturesJson");
  return {
    ...(id === undefined ? {} : { id }),
    suiteId: parseBoundedText(value.suiteId, AGENT_EVAL_LIMITS.maxIdLength, "suiteId"),
    name: parseBoundedText(value.name, AGENT_EVAL_LIMITS.maxNameLength, "name"),
    prompt: parseBoundedText(value.prompt, AGENT_EVAL_LIMITS.maxTextLength, "prompt"),
    ...(fixturesJson === undefined ? {} : { fixturesJson }),
    assertions: parseEvalCaseAssertions(value.assertions),
  };
}

export function parseRunEvalSuiteInput(value: unknown): RunEvalSuiteInput {
  if (!isDynamicRecord(value) || !Array.isArray(value.candidates)) {
    throw new Error("Invalid run eval suite input.");
  }
  if (value.candidates.length === 0 || value.candidates.length > AGENT_EVAL_LIMITS.maxCandidates) {
    throw new Error("Invalid candidates count.");
  }
  const candidates: EvalCandidate[] = value.candidates.map((item) => {
    if (!isDynamicRecord(item)) throw new Error("Invalid eval candidate.");
    return {
      provider: parseBoundedText(item.provider, AGENT_EVAL_LIMITS.maxIdLength, "provider"),
      model: parseBoundedText(item.model, AGENT_EVAL_LIMITS.maxNameLength, "model"),
      promptVersionHash: parseBoundedText(item.promptVersionHash, AGENT_EVAL_LIMITS.maxIdLength, "promptVersionHash"),
    };
  });
  return {
    suiteId: parseBoundedText(value.suiteId, AGENT_EVAL_LIMITS.maxIdLength, "suiteId"),
    candidates,
  };
}

export function decodeEvalSuite(value: unknown): EvalSuite {
  if (!isDynamicRecord(value)) throw new Error("Invalid eval suite.");
  return {
    id: parseBoundedText(value.id, AGENT_EVAL_LIMITS.maxIdLength, "id"),
    name: parseBoundedText(value.name, AGENT_EVAL_LIMITS.maxNameLength, "name"),
    description: parseRawText(value.description, AGENT_EVAL_LIMITS.maxTextLength, "description"),
    createdAt: parseBoundedText(value.createdAt, 64, "createdAt"),
    updatedAt: parseBoundedText(value.updatedAt, 64, "updatedAt"),
  };
}

export function decodeEvalSuites(value: unknown): EvalSuite[] {
  if (!Array.isArray(value)) throw new Error("Invalid eval suites list.");
  return value.map(decodeEvalSuite);
}

export function decodeEvalCase(value: unknown): EvalCase {
  if (!isDynamicRecord(value)) throw new Error("Invalid eval case.");
  return {
    id: parseBoundedText(value.id, AGENT_EVAL_LIMITS.maxIdLength, "id"),
    suiteId: parseBoundedText(value.suiteId, AGENT_EVAL_LIMITS.maxIdLength, "suiteId"),
    name: parseBoundedText(value.name, AGENT_EVAL_LIMITS.maxNameLength, "name"),
    prompt: parseBoundedText(value.prompt, AGENT_EVAL_LIMITS.maxTextLength, "prompt"),
    fixturesJson: parseRawText(value.fixturesJson, AGENT_EVAL_LIMITS.maxTextLength, "fixturesJson"),
    assertions: parseEvalCaseAssertions(value.assertions),
    updatedAt: parseBoundedText(value.updatedAt, 64, "updatedAt"),
  };
}

export function decodeEvalCases(value: unknown): EvalCase[] {
  if (!Array.isArray(value)) throw new Error("Invalid eval cases list.");
  return value.map(decodeEvalCase);
}

export function decodeEvalRun(value: unknown): EvalRun {
  if (!isDynamicRecord(value)) throw new Error("Invalid eval run.");
  return {
    id: parseBoundedText(value.id, AGENT_EVAL_LIMITS.maxIdLength, "id"),
    suiteId: parseBoundedText(value.suiteId, AGENT_EVAL_LIMITS.maxIdLength, "suiteId"),
    candidateProvider: parseBoundedText(value.candidateProvider, AGENT_EVAL_LIMITS.maxIdLength, "candidateProvider"),
    candidateModel: parseBoundedText(value.candidateModel, AGENT_EVAL_LIMITS.maxNameLength, "candidateModel"),
    promptVersionHash: parseBoundedText(value.promptVersionHash, AGENT_EVAL_LIMITS.maxIdLength, "promptVersionHash"),
    passedCases: parseNonNegativeInt(value.passedCases, "passedCases"),
    totalCases: parseNonNegativeInt(value.totalCases, "totalCases"),
    passRate: parseNonNegativeNumber(value.passRate, "passRate"),
    avgLatencyMs: parseNonNegativeNumber(value.avgLatencyMs, "avgLatencyMs"),
    totalCostUsd: parseNonNegativeNumber(value.totalCostUsd, "totalCostUsd"),
    createdAt: parseBoundedText(value.createdAt, 64, "createdAt"),
  };
}

export function decodeEvalRuns(value: unknown): EvalRun[] {
  if (!Array.isArray(value)) throw new Error("Invalid eval runs list.");
  return value.map(decodeEvalRun);
}

export function decodeEvalCaseResult(value: unknown): EvalCaseResult {
  if (!isDynamicRecord(value) || !isBoolean(value.passed)) throw new Error("Invalid eval case result.");
  return {
    id: parseBoundedText(value.id, AGENT_EVAL_LIMITS.maxIdLength, "id"),
    runId: parseBoundedText(value.runId, AGENT_EVAL_LIMITS.maxIdLength, "runId"),
    caseId: parseBoundedText(value.caseId, AGENT_EVAL_LIMITS.maxIdLength, "caseId"),
    passed: value.passed,
    score: parseNonNegativeNumber(value.score, "score"),
    latencyMs: parseNonNegativeNumber(value.latencyMs, "latencyMs"),
    costUsd: parseNonNegativeNumber(value.costUsd, "costUsd"),
    outputPreview: parseRawText(value.outputPreview, AGENT_EVAL_LIMITS.maxTextLength, "outputPreview"),
    failures: parseStringList(value.failures, "failures"),
  };
}

export function decodeEvalComparisonReport(value: unknown): EvalComparisonReport {
  if (!isDynamicRecord(value) || !Array.isArray(value.candidates)) {
    throw new Error("Invalid eval comparison report.");
  }
  const candidates: EvalCandidateReport[] = value.candidates.map((item) => {
    const run = decodeEvalRun(item);
    if (!isDynamicRecord(item) || !Array.isArray(item.results)) {
      throw new Error("Invalid eval candidate report.");
    }
    return { ...run, results: item.results.map(decodeEvalCaseResult) };
  });
  return {
    suiteId: parseBoundedText(value.suiteId, AGENT_EVAL_LIMITS.maxIdLength, "suiteId"),
    candidates,
  };
}
