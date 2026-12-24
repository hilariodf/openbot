import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type EvalCase,
  type EvalCaseResult,
  type EvalRun,
  type EvalSuite,
  parseEvalCaseAssertions,
  type UpsertEvalCaseInput,
  type UpsertEvalSuiteInput,
} from "@openbot/contracts/ipc";
import { isString } from "@openbot/contracts/runtime-values";
import { databaseRow, databaseRows, requiredNumberColumn, requiredStringColumn } from "../database/database-rows";

function parseSuiteRow(raw: unknown): EvalSuite {
  const row = databaseRow(raw);
  if (!row) throw new Error("Invalid eval suite row.");
  return {
    id: requiredStringColumn(row, "id"),
    name: requiredStringColumn(row, "name"),
    description: requiredStringColumn(row, "description"),
    createdAt: requiredStringColumn(row, "created_at"),
    updatedAt: requiredStringColumn(row, "updated_at"),
  };
}

function parseCaseRow(raw: unknown): EvalCase {
  const row = databaseRow(raw);
  if (!row) throw new Error("Invalid eval case row.");
  const rawAssertions = JSON.parse(requiredStringColumn(row, "assertions_json"));
  return {
    id: requiredStringColumn(row, "id"),
    suiteId: requiredStringColumn(row, "suite_id"),
    name: requiredStringColumn(row, "name"),
    prompt: requiredStringColumn(row, "prompt"),
    fixturesJson: requiredStringColumn(row, "fixtures_json"),
    assertions: parseEvalCaseAssertions(rawAssertions),
    updatedAt: requiredStringColumn(row, "updated_at"),
  };
}

function parseRunRow(raw: unknown): EvalRun {
  const row = databaseRow(raw);
  if (!row) throw new Error("Invalid eval run row.");
  return {
    id: requiredStringColumn(row, "id"),
    suiteId: requiredStringColumn(row, "suite_id"),
    candidateProvider: requiredStringColumn(row, "candidate_provider"),
    candidateModel: requiredStringColumn(row, "candidate_model"),
    promptVersionHash: requiredStringColumn(row, "prompt_version_hash"),
    passedCases: requiredNumberColumn(row, "passed_cases"),
    totalCases: requiredNumberColumn(row, "total_cases"),
    passRate: requiredNumberColumn(row, "pass_rate"),
    avgLatencyMs: requiredNumberColumn(row, "avg_latency_ms"),
    totalCostUsd: requiredNumberColumn(row, "total_cost_usd"),
    createdAt: requiredStringColumn(row, "created_at"),
  };
}

function parseFailures(json: string): string[] {
  const parsed = JSON.parse(json);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is string => isString(item));
}

export class EvalStore {
  readonly #connection: DatabaseSync;
  readonly #now: () => Date;

  constructor(database: { readonly connection: DatabaseSync }, options: { readonly now?: () => Date } = {}) {
    this.#connection = database.connection;
    this.#now = options.now ?? (() => new Date());
  }

  listSuites(): EvalSuite[] {
    return databaseRows(
      this.#connection
        .prepare("SELECT id, name, description, created_at, updated_at FROM eval_suites ORDER BY updated_at DESC, name")
        .all(),
    ).map(parseSuiteRow);
  }

  getSuite(suiteId: string): EvalSuite | null {
    const raw = this.#connection
      .prepare("SELECT id, name, description, created_at, updated_at FROM eval_suites WHERE id = ?")
      .get(suiteId);
    return raw === undefined ? null : parseSuiteRow(raw);
  }

  upsertSuite(input: UpsertEvalSuiteInput): EvalSuite {
    const id = input.id ?? `suite-${randomUUID()}`;
    const now = this.#now().toISOString();
    this.#connection
      .prepare(
        `INSERT INTO eval_suites (id, name, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           updated_at = excluded.updated_at`,
      )
      .run(id, input.name, input.description, now, now);
    const saved = this.getSuite(id);
    if (!saved) throw new Error(`Failed to persist eval suite ${id}.`);
    return saved;
  }

  deleteSuite(suiteId: string): boolean {
    const result = this.#connection.prepare("DELETE FROM eval_suites WHERE id = ?").run(suiteId);
    return Number(result.changes) > 0;
  }

  listCases(suiteId: string): EvalCase[] {
    return databaseRows(
      this.#connection
        .prepare(
          "SELECT id, suite_id, name, prompt, fixtures_json, assertions_json, updated_at FROM eval_cases WHERE suite_id = ? ORDER BY name",
        )
        .all(suiteId),
    ).map(parseCaseRow);
  }

  upsertCase(input: UpsertEvalCaseInput): EvalCase {
    const id = input.id ?? `case-${randomUUID()}`;
    const now = this.#now().toISOString();
    const fixturesJson = input.fixturesJson ?? "{}";
    const assertionsJson = JSON.stringify(input.assertions);
    this.#connection
      .prepare(
        `INSERT INTO eval_cases (id, suite_id, name, prompt, fixtures_json, assertions_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           prompt = excluded.prompt,
           fixtures_json = excluded.fixtures_json,
           assertions_json = excluded.assertions_json,
           updated_at = excluded.updated_at`,
      )
      .run(id, input.suiteId, input.name, input.prompt, fixturesJson, assertionsJson, now);
    const raw = this.#connection
      .prepare(
        "SELECT id, suite_id, name, prompt, fixtures_json, assertions_json, updated_at FROM eval_cases WHERE id = ?",
      )
      .get(id);
    if (raw === undefined) throw new Error(`Failed to persist eval case ${id}.`);
    return parseCaseRow(raw);
  }

  saveRun(run: EvalRun, results: readonly EvalCaseResult[]): void {
    this.#connection
      .prepare(
        `INSERT INTO eval_runs (
           id, suite_id, candidate_provider, candidate_model, prompt_version_hash,
           passed_cases, total_cases, pass_rate, avg_latency_ms, total_cost_usd, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.suiteId,
        run.candidateProvider,
        run.candidateModel,
        run.promptVersionHash,
        run.passedCases,
        run.totalCases,
        run.passRate,
        run.avgLatencyMs,
        run.totalCostUsd,
        run.createdAt,
      );

    const insertResult = this.#connection.prepare(
      `INSERT INTO eval_results (
         id, run_id, case_id, passed, score, latency_ms, cost_usd, output_preview, failures_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const result of results) {
      insertResult.run(
        result.id,
        result.runId,
        result.caseId,
        result.passed ? 1 : 0,
        result.score,
        result.latencyMs,
        result.costUsd,
        result.outputPreview,
        JSON.stringify(result.failures),
      );
    }
  }

  listRuns(suiteId: string): EvalRun[] {
    return databaseRows(
      this.#connection
        .prepare(
          `SELECT id, suite_id, candidate_provider, candidate_model, prompt_version_hash,
                  passed_cases, total_cases, pass_rate, avg_latency_ms, total_cost_usd, created_at
           FROM eval_runs WHERE suite_id = ? ORDER BY created_at DESC`,
        )
        .all(suiteId),
    ).map(parseRunRow);
  }

  listResults(runId: string): EvalCaseResult[] {
    return databaseRows(
      this.#connection
        .prepare(
          `SELECT id, run_id, case_id, passed, score, latency_ms, cost_usd, output_preview, failures_json
           FROM eval_results WHERE run_id = ?`,
        )
        .all(runId),
    ).map((row) => ({
      id: requiredStringColumn(row, "id"),
      runId: requiredStringColumn(row, "run_id"),
      caseId: requiredStringColumn(row, "case_id"),
      passed: requiredNumberColumn(row, "passed") === 1,
      score: requiredNumberColumn(row, "score"),
      latencyMs: requiredNumberColumn(row, "latency_ms"),
      costUsd: requiredNumberColumn(row, "cost_usd"),
      outputPreview: requiredStringColumn(row, "output_preview"),
      failures: parseFailures(requiredStringColumn(row, "failures_json")),
    }));
  }
}
