// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { confineSpawnTarget } from "./process-confinement";
import { probeSandboxCapability, probeSandboxCapabilitySync, resetSandboxCapabilityCache } from "./sandbox-capability";

const tempDirs: string[] = [];
afterEach(() => {
  resetSandboxCapabilityCache();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("probeSandboxCapability", () => {
  it("reports macos-sandbox-exec available when /usr/bin/sandbox-exec exists", async () => {
    const result = await Effect.runPromise(
      probeSandboxCapability({
        platform: "darwin",
        fileExists: (path) => path === "/usr/bin/sandbox-exec",
        runCommand: () => ({ status: 0, stderr: "" }),
      }),
    );
    expect(result).toEqual({
      backend: "macos-sandbox-exec",
      available: true,
      reason: null,
    });
  });

  it("reports macos-sandbox-exec unavailable when binary is missing", () => {
    const result = probeSandboxCapabilitySync({
      platform: "darwin",
      fileExists: () => false,
      runCommand: () => ({ status: 1, stderr: "" }),
    });
    expect(result.backend).toBe("macos-sandbox-exec");
    expect(result.available).toBe(false);
    expect(result.reason).toMatch(/sandbox-exec/i);
  });

  it("reports linux-bwrap available when bwrap probe exits 0", async () => {
    const result = await Effect.runPromise(
      probeSandboxCapability({
        platform: "linux",
        fileExists: (path) => path === "/usr/bin/bwrap" || path === "/bin/true",
        runCommand: (command, args) => {
          expect(command).toBe("/usr/bin/bwrap");
          expect(args).toContain("--unshare-user");
          return { status: 0, stderr: "" };
        },
      }),
    );
    expect(result).toEqual({
      backend: "linux-bwrap",
      available: true,
      reason: null,
    });
  });

  it("reports explicit unavailability when bwrap fails in Docker without user namespaces", () => {
    const result = probeSandboxCapabilitySync({
      platform: "linux",
      fileExists: (path) => path === "/usr/bin/bwrap" || path === "/bin/true",
      runCommand: () => ({
        status: 1,
        stderr: "bwrap: Creating new namespace failed: Operation not permitted (EPERM)",
      }),
    });
    expect(result.backend).toBe("linux-bwrap");
    expect(result.available).toBe(false);
    expect(result.reason).toMatch(/operation not permitted|eperm|namespace/i);
  });

  it("reports none unavailable when bwrap binary is missing on Linux", () => {
    const result = probeSandboxCapabilitySync({
      platform: "linux",
      fileExists: () => false,
      runCommand: () => ({ status: 127, stderr: "not found" }),
    });
    expect(result.backend).toBe("none");
    expect(result.available).toBe(false);
    expect(result.reason).toMatch(/bwrap/i);
  });

  it("wraps Linux spawn target with bwrap when confinement is available", () => {
    const root = mkdtempSync(join(tmpdir(), "openbot-bwrap-test-"));
    tempDirs.push(root);
    const wrapped = confineSpawnTarget(
      { command: "/usr/bin/env", args: ["echo", "hi"], windowsVerbatimArguments: false },
      { writableRoots: [root] },
      { writable: [], protected: [] },
      "linux",
      {
        platform: "linux",
        fileExists: (path) => path === "/usr/bin/bwrap" || path === "/bin/true" || path === root,
        runCommand: () => ({ status: 0, stderr: "" }),
      },
    );
    expect(wrapped.command).toBe("/usr/bin/bwrap");
    expect(wrapped.args).toContain("--ro-bind");
    expect(wrapped.args).toContain("--dev");
    expect(wrapped.args).toContain("--proc");
    expect(wrapped.args).toContain("--bind");
    expect(wrapped.args).toContain(root);
    expect(wrapped.args.slice(-3)).toEqual(["/usr/bin/env", "echo", "hi"]);
  });

  it("throws ProcessConfinementUnavailableError with real diagnostic reason on Linux when bwrap is blocked", () => {
    const root = mkdtempSync(join(tmpdir(), "openbot-bwrap-blocked-"));
    tempDirs.push(root);
    expect(() =>
      confineSpawnTarget(
        { command: "/usr/bin/env", args: ["echo", "hi"], windowsVerbatimArguments: false },
        { writableRoots: [root] },
        { writable: [], protected: [] },
        "linux",
        {
          platform: "linux",
          fileExists: (path) => path === "/usr/bin/bwrap" || path === "/bin/true" || path === root,
          runCommand: () => ({ status: 1, stderr: "bwrap: setting up uid map: Permission denied" }),
        },
      ),
    ).toThrow(/Permission denied/i);
  });
});
