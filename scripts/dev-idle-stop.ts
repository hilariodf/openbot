import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import type { UsedDevApp } from "./dev-automation/dev-activity-file";

const DEFAULT_IDLE_MINUTES = 240;
const SHORTEST_IDLE_MINUTES = 5;
const LONGEST_CHECK_INTERVAL_MS = 60_000;
const CHECKS_PER_IDLE_PERIOD = 5;
const LSOF_FOUND_NOTHING = 1;

export function readDevIdleMinutes(value = process.env.OPENBOT_DEV_IDLE_MINUTES): number {
  if (value === undefined || value.trim() === "") return DEFAULT_IDLE_MINUTES;
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || (minutes !== 0 && minutes < SHORTEST_IDLE_MINUTES)) {
    throw new Error(`OPENBOT_DEV_IDLE_MINUTES must be 0 (never stop), or ${SHORTEST_IDLE_MINUTES} or more.`);
  }
  return minutes;
}

export function stopWhenAppsAreUnused(
  apps: readonly UsedDevApp[],
  idleMinutes: number,
  stop: () => void,
): { cancel(): void } {
  if (idleMinutes === 0 || apps.length === 0) return { cancel: () => {} };
  const idleMs = idleMinutes * 60_000;
  const intervalMs = Math.min(LONGEST_CHECK_INTERVAL_MS, idleMs / CHECKS_PER_IDLE_PERIOD);
  let seenActivity = lastActivity(apps);
  let unusedMs = 0;
  let cancelled = false;
  let timer: NodeJS.Timeout;
  const check = async (): Promise<void> => {
    const activity = lastActivity(apps);
    const used = activity !== seenActivity || (await hasDebuggingClient(apps));
    if (cancelled) return;
    seenActivity = activity;
    unusedMs = used ? 0 : unusedMs + intervalMs;
    if (unusedMs >= idleMs) stop();
    else schedule();
  };
  const schedule = (): void => {
    timer = setTimeout(() => void check(), intervalMs);
    timer.unref();
  };
  schedule();
  return {
    cancel: () => {
      cancelled = true;
      clearTimeout(timer);
    },
  };
}

function lastActivity(apps: readonly UsedDevApp[]): number {
  return Math.max(...apps.map(({ activityFile }) => statSync(activityFile, { throwIfNoEntry: false })?.mtimeMs ?? 0));
}

function hasDebuggingClient(apps: readonly UsedDevApp[]): Promise<boolean> {
  const ports = apps.map(({ remoteDebuggingPort }) => remoteDebuggingPort).join(",");
  return new Promise((resolveUse) => {
    execFile("lsof", ["-nP", "-t", `-iTCP:${ports}`, "-sTCP:ESTABLISHED"], (error, output) => {
      resolveUse(error ? error.code !== LSOF_FOUND_NOTHING : output.trim() !== "");
    });
  });
}
