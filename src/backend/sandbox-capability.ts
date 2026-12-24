import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { Effect } from "effect";

export type SandboxBackend = "macos-sandbox-exec" | "linux-bwrap" | "linux-landlock" | "windows-appcontainer" | "none";

export interface SandboxCapability {
  readonly backend: SandboxBackend;
  readonly available: boolean;
  readonly reason: string | null;
}

export interface SandboxCommandResult {
  readonly status: number | null;
  readonly stderr: string;
}

export interface SandboxProbeDeps {
  readonly platform?: NodeJS.Platform;
  readonly fileExists?: (path: string) => boolean;
  readonly runCommand?: (command: string, args: readonly string[]) => SandboxCommandResult;
}

const SANDBOX_EXEC_PATH = "/usr/bin/sandbox-exec";
const LINUX_BWRAP_CANDIDATES = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"] as const;
const LINUX_TRUE_CANDIDATES = ["/bin/true", "/usr/bin/true"] as const;

let cachedHostCapability: SandboxCapability | null = null;

function defaultRunCommand(command: string, args: readonly string[]): SandboxCommandResult {
  const result = spawnSync(command, [...args], {
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
    timeout: 5_000,
  });
  const stderr = typeof result.stderr === "string" ? result.stderr : "";
  const errorText = result.error ? result.error.message : "";
  return {
    status: result.status,
    stderr: stderr || errorText,
  };
}

export function findLinuxBwrapPath(fileExists: (path: string) => boolean = existsSync): string | null {
  return LINUX_BWRAP_CANDIDATES.find((candidate) => fileExists(candidate)) ?? null;
}

function findLinuxTruePath(fileExists: (path: string) => boolean): string {
  return LINUX_TRUE_CANDIDATES.find((candidate) => fileExists(candidate)) ?? "/bin/true";
}

function computeSandboxCapability(deps?: SandboxProbeDeps): SandboxCapability {
  const platform = deps?.platform ?? process.platform;
  const fileExists = deps?.fileExists ?? existsSync;
  const runCommand = deps?.runCommand ?? defaultRunCommand;

  if (platform === "darwin") {
    if (fileExists(SANDBOX_EXEC_PATH)) {
      return { backend: "macos-sandbox-exec", available: true, reason: null };
    }
    return {
      backend: "macos-sandbox-exec",
      available: false,
      reason: `macOS sandbox-exec binary not found at ${SANDBOX_EXEC_PATH}.`,
    };
  }

  if (platform === "linux") {
    const bwrapPath = findLinuxBwrapPath(fileExists);
    if (!bwrapPath) {
      return {
        backend: "none",
        available: false,
        reason: "Linux bubblewrap (bwrap) is not installed on this host.",
      };
    }
    const truePath = findLinuxTruePath(fileExists);
    const probe = runCommand(bwrapPath, ["--ro-bind", "/", "/", "--unshare-user", "--", truePath]);
    if (probe.status === 0) {
      return { backend: "linux-bwrap", available: true, reason: null };
    }
    return {
      backend: "linux-bwrap",
      available: false,
      reason:
        probe.stderr.trim() ||
        "Linux bubblewrap user-namespace confinement is blocked on this host (e.g. unprivileged container).",
    };
  }

  if (platform === "win32") {
    return {
      backend: "windows-appcontainer",
      available: false,
      reason: "Windows AppContainer confinement is not available on this host.",
    };
  }

  return {
    backend: "none",
    available: false,
    reason: `Process confinement is not supported on ${platform}.`,
  };
}

export function probeSandboxCapabilitySync(deps?: SandboxProbeDeps): SandboxCapability {
  if (deps !== undefined) {
    return computeSandboxCapability(deps);
  }
  if (cachedHostCapability === null) {
    cachedHostCapability = computeSandboxCapability();
  }
  return cachedHostCapability;
}

export const probeSandboxCapability = Effect.fn("probeSandboxCapability")(function* (deps?: SandboxProbeDeps) {
  return yield* Effect.sync(() => probeSandboxCapabilitySync(deps));
});

export function resetSandboxCapabilityCache(): void {
  cachedHostCapability = null;
}
