// @vitest-environment node

import { WORKFLOW_CODE_NODE_FORMAT, WORKFLOW_FORMAT } from "@openbot/contracts/ipc";
import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { runWorkflowCode, runWorkflowOutputWithDryRun } from "./workflow-code-sandbox";

describe("workflow-code-sandbox (M9)", () => {
  it("transforms JSON input and captures logs inside isolated QuickJS", async () => {
    const result = await Effect.runPromise(
      runWorkflowCode({
        source: `
          log("items=" + inputs.items.length);
          return { total: inputs.items.reduce((sum, n) => sum + n, 0), doubled: inputs.items.map((n) => n * 2) };
        `,
        inputs: { items: [1, 2, 3, 4] },
        timeoutMs: 2_000,
      }),
    );

    expect(result.value).toEqual({ total: 10, doubled: [2, 4, 6, 8] });
    expect(result.logs).toEqual(["items=4"]);
  });

  it("interrupts infinite loop within deadline without hanging", async () => {
    const started = Date.now();
    const res = await Effect.runPromise(
      Effect.result(
        runWorkflowCode({
          source: "while (true) {}",
          inputs: {},
          timeoutMs: 250,
        }),
      ),
    );
    const elapsed = Date.now() - started;

    expect(Result.isFailure(res)).toBe(true);
    if (Result.isFailure(res)) {
      expect(res.failure._tag).toBe("WorkflowCodeError");
    }
    expect(elapsed).toBeLessThan(3_000);
  });

  it("enforces memory limit and isolates host globals", async () => {
    const memoryRes = await Effect.runPromise(
      Effect.result(
        runWorkflowCode({
          source: "const arr = []; while (arr.length < 1e7) { arr.push('x'.repeat(1024)); } return arr.length;",
          inputs: {},
          timeoutMs: 2_000,
          memoryLimitBytes: 4 * 1024 * 1024,
        }),
      ),
    );
    expect(Result.isFailure(memoryRes)).toBe(true);

    const globalsRes = await Effect.runPromise(
      runWorkflowCode({
        source: `return { hasProcess: typeof process !== "undefined", hasRequire: typeof require !== "undefined", hasFetch: typeof fetch !== "undefined" };`,
        inputs: {},
      }),
    );
    expect(globalsRes.value).toEqual({ hasProcess: false, hasRequire: false, hasFetch: false });
  });

  it("suppresses network side effects when dryRun is true", async () => {
    let called = false;
    const dry = await Effect.runPromise(
      runWorkflowOutputWithDryRun(
        {
          dryRun: true,
          target: "webhook",
          payload: { message: "deploy complete" },
        },
        async () => {
          called = true;
          return { delivered: true };
        },
      ),
    );
    expect(called).toBe(false);
    expect(dry.dryRun).toBe(true);
    expect(dry.simulatedPayload).toEqual({ message: "deploy complete" });

    const live = await Effect.runPromise(
      runWorkflowOutputWithDryRun(
        {
          dryRun: false,
          target: "webhook",
          payload: { message: "deploy complete" },
        },
        async () => {
          called = true;
          return { delivered: true };
        },
      ),
    );
    expect(called).toBe(true);
    expect(live.dryRun).toBe(false);
  });

  it("bumps WORKFLOW_FORMAT to 6 with WORKFLOW_CODE_NODE_FORMAT", () => {
    expect(WORKFLOW_CODE_NODE_FORMAT).toBe(6);
    expect(WORKFLOW_FORMAT).toBe(6);
  });
});
