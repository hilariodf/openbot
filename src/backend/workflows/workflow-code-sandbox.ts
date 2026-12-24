import releaseSyncVariant from "@jitl/quickjs-wasmfile-release-sync";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Schema } from "effect";
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSWASMModule,
  shouldInterruptAfterDeadline,
} from "quickjs-emscripten-core";

export const WORKFLOW_CODE_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
export const WORKFLOW_CODE_STACK_LIMIT_BYTES = 1024 * 1024;
export const WORKFLOW_CODE_DEFAULT_TIMEOUT_MS = 5_000;
const LOG_LIMIT_ENTRIES = 100;
const LOG_LIMIT_CHARS = 8_000;

export class WorkflowCodeError extends Schema.TaggedError<WorkflowCodeError>()("WorkflowCodeError", {
  code: Schema.Literals(["timeout", "runtime_error", "invalid_output"]),
  message: Schema.String,
}) {}

export interface RunWorkflowCodeInput {
  readonly source: string;
  readonly inputs: DynamicRecord;
  readonly timeoutMs?: number;
  readonly memoryLimitBytes?: number;
}

export interface RunWorkflowCodeResult {
  readonly value: unknown;
  readonly logs: readonly string[];
}

export interface DryRunOutputResult {
  readonly dryRun: boolean;
  readonly target: string;
  readonly simulatedPayload?: unknown;
  readonly result?: unknown;
}

let cachedModule: Promise<QuickJSWASMModule> | null = null;

function getQuickJsModule(): Promise<QuickJSWASMModule> {
  if (!cachedModule) {
    cachedModule = newQuickJSWASMModuleFromVariant(releaseSyncVariant);
  }
  return cachedModule;
}

export const runWorkflowCode = Effect.fn("Workflows.runWorkflowCode")(function* (
  input: RunWorkflowCodeInput,
): Effect.fn.Return<RunWorkflowCodeResult, WorkflowCodeError> {
  const timeoutMs = input.timeoutMs ?? WORKFLOW_CODE_DEFAULT_TIMEOUT_MS;
  const memoryLimitBytes = input.memoryLimitBytes ?? WORKFLOW_CODE_MEMORY_LIMIT_BYTES;

  const module = yield* Effect.tryPromise({
    try: () => getQuickJsModule(),
    catch: (error) =>
      new WorkflowCodeError({
        code: "runtime_error",
        message: error instanceof Error ? error.message : String(error),
      }),
  });

  return yield* Effect.try({
    try: () => {
      const runtime = module.newRuntime();
      runtime.setMemoryLimit(memoryLimitBytes);
      runtime.setMaxStackSize(WORKFLOW_CODE_STACK_LIMIT_BYTES);
      runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs));

      const context = runtime.newContext();
      try {
        const logs: string[] = [];
        const logFn = context.newFunction("log", (...args) => {
          if (logs.length >= LOG_LIMIT_ENTRIES) return;
          const line = args
            .map((arg) => {
              const dumped = context.dump(arg);
              return typeof dumped === "string" ? dumped : JSON.stringify(dumped);
            })
            .join(" ")
            .slice(0, LOG_LIMIT_CHARS);
          logs.push(line);
        });
        context.setProp(context.global, "log", logFn);
        logFn.dispose();

        const serializedInputs = JSON.stringify(input.inputs ?? {});
        const inputsHandle = context.newString(serializedInputs);
        context.setProp(context.global, "__inputsJson", inputsHandle);
        inputsHandle.dispose();

        const wrapped = `(function() {\n  const inputs = JSON.parse(__inputsJson);\n  const __fn = function(inputs, log) {\n${input.source}\n  };\n  return JSON.stringify(__fn(inputs, log));\n})();`;
        const evaluation = context.evalCode(wrapped, "workflow-code.js");
        if (evaluation.error) {
          const errValue = context.dump(evaluation.error);
          evaluation.error.dispose();
          const message =
            typeof errValue === "string"
              ? errValue
              : errValue !== null && typeof errValue === "object" && "message" in errValue
                ? String(errValue.message)
                : JSON.stringify(errValue);
          const isTimeout = message.toLowerCase().includes("interrupt");
          throw new WorkflowCodeError({
            code: isTimeout ? "timeout" : "runtime_error",
            message,
          });
        }

        const rawResult = context.dump(evaluation.value);
        evaluation.value.dispose();
        const value = typeof rawResult === "string" ? JSON.parse(rawResult) : rawResult;
        return { value, logs };
      } finally {
        context.dispose();
        runtime.dispose();
      }
    },
    catch: (error) =>
      error instanceof WorkflowCodeError
        ? error
        : new WorkflowCodeError({
            code: "runtime_error",
            message: error instanceof Error ? error.message : String(error),
          }),
  });
});

export const runWorkflowOutputWithDryRun = Effect.fn("Workflows.runWorkflowOutputWithDryRun")(function* (
  input: { readonly dryRun?: boolean; readonly target: string; readonly payload: unknown },
  executeSideEffect: () => Promise<unknown>,
): Effect.fn.Return<DryRunOutputResult, WorkflowCodeError> {
  if (input.dryRun) {
    return {
      dryRun: true,
      target: input.target,
      simulatedPayload: input.payload,
    };
  }
  const result = yield* Effect.tryPromise({
    try: () => executeSideEffect(),
    catch: (error) =>
      new WorkflowCodeError({
        code: "runtime_error",
        message: error instanceof Error ? error.message : String(error),
      }),
  });
  return {
    dryRun: false,
    target: input.target,
    result,
  };
});
