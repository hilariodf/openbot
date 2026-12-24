import { isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const TURN_SNAPSHOT_ENTRY_KINDS = ["modified", "created", "deleted"] as const;
export type TurnSnapshotEntryKind = (typeof TURN_SNAPSHOT_ENTRY_KINDS)[number];

export interface TurnSnapshotSummary {
  readonly snapshotId: string;
  readonly agentId: string;
  readonly threadId: string;
  readonly turnId: string;
  readonly createdAt: string;
  readonly finalizedAt: string | null;
  readonly modifiedCount: number;
  readonly createdCount: number;
  readonly deletedCount: number;
  readonly totalBytes: number;
}

export interface TurnSnapshotEntry {
  readonly path: string;
  readonly kind: TurnSnapshotEntryKind;
  readonly beforeHash: string | null;
  readonly afterHash: string | null;
  readonly sizeBytes: number;
}

export interface TurnSnapshotDiff {
  readonly snapshot: TurnSnapshotSummary;
  readonly entries: readonly TurnSnapshotEntry[];
}

export interface ListTurnSnapshotsInput {
  readonly agentId?: string;
}

export interface DiffTurnSnapshotInput {
  readonly snapshotId: string;
}

export interface TurnRollbackInput {
  readonly snapshotId: string;
  readonly paths?: readonly string[];
  readonly force?: boolean;
}

export interface TurnRollbackResult {
  readonly status: "restored" | "conflict";
  readonly restored: readonly string[];
  readonly removed: readonly string[];
  readonly conflicts: readonly string[];
}

export const TURN_SNAPSHOT_LIMITS = {
  maxIdLength: 256,
  maxPathLength: 2_048,
  maxPathsPerCall: 2_000,
  maxSnapshotsReturned: 200,
  maxEntriesReturned: 2_000,
} as const;

function parseBoundedText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.trim().length === 0 || value.length > max) {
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

export function parseListTurnSnapshotsInput(value: unknown): ListTurnSnapshotsInput {
  if (value === undefined || value === null) return {};
  if (!isDynamicRecord(value)) throw new Error("Invalid list turn snapshots input.");
  if (value.agentId === undefined) return {};
  return { agentId: parseBoundedText(value.agentId, TURN_SNAPSHOT_LIMITS.maxIdLength, "agentId") };
}

export function parseDiffTurnSnapshotInput(value: unknown): DiffTurnSnapshotInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid diff turn snapshot input.");
  return { snapshotId: parseBoundedText(value.snapshotId, TURN_SNAPSHOT_LIMITS.maxIdLength, "snapshotId") };
}

export function parseTurnRollbackInput(value: unknown): TurnRollbackInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid turn rollback input.");
  const snapshotId = parseBoundedText(value.snapshotId, TURN_SNAPSHOT_LIMITS.maxIdLength, "snapshotId");
  let paths: string[] | undefined;
  if (value.paths !== undefined) {
    if (!Array.isArray(value.paths) || value.paths.length > TURN_SNAPSHOT_LIMITS.maxPathsPerCall) {
      throw new Error("Invalid rollback paths.");
    }
    paths = value.paths.map((entry) => parseBoundedText(entry, TURN_SNAPSHOT_LIMITS.maxPathLength, "path"));
  }
  let force: boolean | undefined;
  if (value.force !== undefined) {
    if (!isBoolean(value.force)) throw new Error("Invalid force flag.");
    force = value.force;
  }
  return {
    snapshotId,
    ...(paths === undefined ? {} : { paths }),
    ...(force === undefined ? {} : { force }),
  };
}

export function decodeTurnSnapshotSummary(value: unknown): TurnSnapshotSummary {
  if (!isDynamicRecord(value)) throw new Error("Invalid turn snapshot summary.");
  const finalizedAt = value.finalizedAt === null ? null : parseBoundedText(value.finalizedAt, 64, "finalizedAt");
  return {
    snapshotId: parseBoundedText(value.snapshotId, TURN_SNAPSHOT_LIMITS.maxIdLength, "snapshotId"),
    agentId: parseBoundedText(value.agentId, TURN_SNAPSHOT_LIMITS.maxIdLength, "agentId"),
    threadId: parseBoundedText(value.threadId, TURN_SNAPSHOT_LIMITS.maxIdLength, "threadId"),
    turnId: parseBoundedText(value.turnId, TURN_SNAPSHOT_LIMITS.maxIdLength, "turnId"),
    createdAt: parseBoundedText(value.createdAt, 64, "createdAt"),
    finalizedAt,
    modifiedCount: parseNonNegativeInt(value.modifiedCount, "modifiedCount"),
    createdCount: parseNonNegativeInt(value.createdCount, "createdCount"),
    deletedCount: parseNonNegativeInt(value.deletedCount, "deletedCount"),
    totalBytes: parseNonNegativeInt(value.totalBytes, "totalBytes"),
  };
}

export function decodeTurnSnapshotList(value: unknown): TurnSnapshotSummary[] {
  if (!Array.isArray(value)) throw new Error("Invalid turn snapshot list.");
  return value.map(decodeTurnSnapshotSummary);
}

export function decodeTurnSnapshotEntry(value: unknown): TurnSnapshotEntry {
  if (!isDynamicRecord(value)) throw new Error("Invalid turn snapshot entry.");
  if (!isOneOf(TURN_SNAPSHOT_ENTRY_KINDS, value.kind)) throw new Error("Invalid turn snapshot entry kind.");
  return {
    path: parseBoundedText(value.path, TURN_SNAPSHOT_LIMITS.maxPathLength, "path"),
    kind: value.kind,
    beforeHash: value.beforeHash === null ? null : parseBoundedText(value.beforeHash, 128, "beforeHash"),
    afterHash: value.afterHash === null ? null : parseBoundedText(value.afterHash, 128, "afterHash"),
    sizeBytes: parseNonNegativeInt(value.sizeBytes, "sizeBytes"),
  };
}

export function decodeTurnSnapshotDiff(value: unknown): TurnSnapshotDiff {
  if (!isDynamicRecord(value) || !Array.isArray(value.entries)) {
    throw new Error("Invalid turn snapshot diff.");
  }
  return {
    snapshot: decodeTurnSnapshotSummary(value.snapshot),
    entries: value.entries.map(decodeTurnSnapshotEntry),
  };
}

export function decodeTurnRollbackResult(value: unknown): TurnRollbackResult {
  if (!isDynamicRecord(value)) throw new Error("Invalid turn rollback result.");
  if (value.status !== "restored" && value.status !== "conflict") {
    throw new Error("Invalid turn rollback status.");
  }
  if (!Array.isArray(value.restored) || !Array.isArray(value.removed) || !Array.isArray(value.conflicts)) {
    throw new Error("Invalid turn rollback path lists.");
  }
  return {
    status: value.status,
    restored: value.restored.map((item) => parseBoundedText(item, TURN_SNAPSHOT_LIMITS.maxPathLength, "restored path")),
    removed: value.removed.map((item) => parseBoundedText(item, TURN_SNAPSHOT_LIMITS.maxPathLength, "removed path")),
    conflicts: value.conflicts.map((item) =>
      parseBoundedText(item, TURN_SNAPSHOT_LIMITS.maxPathLength, "conflict path"),
    ),
  };
}
