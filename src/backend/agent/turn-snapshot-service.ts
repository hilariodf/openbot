import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type {
  TurnRollbackResult,
  TurnSnapshotDiff,
  TurnSnapshotEntry,
  TurnSnapshotSummary,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Schema } from "effect";
import { isPathInside } from "../path-containment";

export const DEFAULT_SNAPSHOT_MAX_BYTES = 500 * 1024 * 1024;
export const DEFAULT_SNAPSHOT_MAX_TURNS_PER_AGENT = 30;
const MAX_SNAPSHOT_FILE_BYTES = 10 * 1024 * 1024;
const SKIPPED_DIR_NAMES = new Set([".git", "node_modules", ".next", "dist", "out"]);

export class TurnSnapshotError extends Schema.TaggedError<TurnSnapshotError>()("TurnSnapshotError", {
  code: Schema.Literals(["snapshot_not_found", "invalid_snapshot", "io_error"]),
  message: Schema.String,
}) {}

interface FileRecord {
  readonly path: string;
  readonly hash: string;
  readonly sizeBytes: number;
}

interface SnapshotManifest {
  readonly snapshotId: string;
  readonly agentId: string;
  readonly threadId: string;
  readonly turnId: string;
  readonly createdAt: string;
  readonly finalizedAt: string | null;
  readonly roots: readonly string[];
  readonly beforeFiles: readonly FileRecord[];
  readonly afterFiles: readonly FileRecord[];
  readonly entries: readonly TurnSnapshotEntry[];
  readonly totalBytes: number;
}

export interface TurnSnapshotServiceOptions {
  readonly snapshotsRoot: string;
  readonly maxBytes?: number;
  readonly maxTurnsPerAgent?: number;
  readonly now?: () => Date;
}

function sha256Buffer(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function encodeSnapshotId(agentId: string, turnId: string): string {
  return `${encodeURIComponent(agentId)}::${encodeURIComponent(turnId)}`;
}

function safeSegment(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function isContainedInRoots(candidate: string, realRoots: readonly string[]): boolean {
  if (!isAbsolute(candidate)) return false;
  return realRoots.some((root) => isPathInside(root, candidate));
}

function resolveExistingRoot(root: string): string | null {
  try {
    return realpathSync(root);
  } catch {
    return null;
  }
}

function isTargetSafeForWrite(candidate: string, realRoots: readonly string[]): boolean {
  if (!isAbsolute(candidate)) return false;
  const resolvedCandidate = resolve(candidate);
  if (!isContainedInRoots(resolvedCandidate, realRoots)) return false;
  try {
    const info = lstatSync(resolvedCandidate);
    if (info.isSymbolicLink()) return false;
    const real = realpathSync(resolvedCandidate);
    return isContainedInRoots(real, realRoots);
  } catch {
    // Missing file: check nearest existing ancestor resolves inside roots.
    let parent = dirname(resolvedCandidate);
    while (parent !== dirname(parent)) {
      if (existsSync(parent)) {
        try {
          const realParent = realpathSync(parent);
          return isContainedInRoots(realParent, realRoots);
        } catch {
          return false;
        }
      }
      parent = dirname(parent);
    }
    return false;
  }
}

function collectFiles(root: string, realRoot: string): FileRecord[] {
  const records: FileRecord[] = [];
  const stack: string[] = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!dir) break;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (SKIPPED_DIR_NAMES.has(name)) continue;
      const fullPath = join(dir, name);
      let info: ReturnType<typeof lstatSync>;
      try {
        info = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (info.isSymbolicLink()) continue;
      let realPath: string;
      try {
        realPath = realpathSync(fullPath);
      } catch {
        continue;
      }
      if (!isPathInside(realRoot, realPath)) continue;
      if (info.isDirectory()) {
        stack.push(fullPath);
      } else if (info.isFile() && info.size <= MAX_SNAPSHOT_FILE_BYTES) {
        const data = readFileSync(fullPath);
        records.push({
          path: fullPath,
          hash: sha256Buffer(data),
          sizeBytes: data.byteLength,
        });
      }
    }
  }
  return records.sort((a, b) => a.path.localeCompare(b.path));
}

function directoryBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const target = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(target);
      } else if (entry.isFile()) {
        try {
          total += statSync(target).size;
        } catch {
          // Ignore disappeared files while measuring.
        }
      }
    }
  }
  return total;
}

function summaryOf(manifest: SnapshotManifest): TurnSnapshotSummary {
  let modifiedCount = 0;
  let createdCount = 0;
  let deletedCount = 0;
  for (const entry of manifest.entries) {
    if (entry.kind === "modified") modifiedCount += 1;
    else if (entry.kind === "created") createdCount += 1;
    else if (entry.kind === "deleted") deletedCount += 1;
  }
  return {
    snapshotId: manifest.snapshotId,
    agentId: manifest.agentId,
    threadId: manifest.threadId,
    turnId: manifest.turnId,
    createdAt: manifest.createdAt,
    finalizedAt: manifest.finalizedAt,
    modifiedCount,
    createdCount,
    deletedCount,
    totalBytes: manifest.totalBytes,
  };
}

function fileHashIfExists(filePath: string): string | null {
  try {
    const info = lstatSync(filePath);
    if (info.isSymbolicLink() || !info.isFile()) return null;
    return sha256Buffer(readFileSync(filePath));
  } catch {
    return null;
  }
}

function parseFileRecord(value: unknown): FileRecord | null {
  if (!isDynamicRecord(value)) return null;
  if (typeof value.path !== "string" || typeof value.hash !== "string" || typeof value.sizeBytes !== "number") {
    return null;
  }
  return { path: value.path, hash: value.hash, sizeBytes: value.sizeBytes };
}

function parseSnapshotEntry(value: unknown): TurnSnapshotEntry | null {
  if (!isDynamicRecord(value)) return null;
  const kind = value.kind;
  if (kind !== "modified" && kind !== "created" && kind !== "deleted") return null;
  if (typeof value.path !== "string" || typeof value.sizeBytes !== "number") return null;
  if (value.beforeHash !== null && typeof value.beforeHash !== "string") return null;
  if (value.afterHash !== null && typeof value.afterHash !== "string") return null;
  return {
    path: value.path,
    kind,
    beforeHash: value.beforeHash,
    afterHash: value.afterHash,
    sizeBytes: value.sizeBytes,
  };
}

function parseManifest(raw: string): SnapshotManifest | null {
  const value = JSON.parse(raw);
  if (!isDynamicRecord(value)) return null;
  if (
    typeof value.snapshotId !== "string" ||
    typeof value.agentId !== "string" ||
    typeof value.threadId !== "string" ||
    typeof value.turnId !== "string" ||
    typeof value.createdAt !== "string" ||
    (value.finalizedAt !== null && typeof value.finalizedAt !== "string") ||
    typeof value.totalBytes !== "number" ||
    !Array.isArray(value.roots) ||
    !Array.isArray(value.beforeFiles) ||
    !Array.isArray(value.afterFiles) ||
    !Array.isArray(value.entries)
  ) {
    return null;
  }
  const roots = value.roots.filter((item): item is string => typeof item === "string");
  const beforeFiles = value.beforeFiles.map(parseFileRecord).filter((item): item is FileRecord => item !== null);
  const afterFiles = value.afterFiles.map(parseFileRecord).filter((item): item is FileRecord => item !== null);
  const entries = value.entries.map(parseSnapshotEntry).filter((item): item is TurnSnapshotEntry => item !== null);
  return {
    snapshotId: value.snapshotId,
    agentId: value.agentId,
    threadId: value.threadId,
    turnId: value.turnId,
    createdAt: value.createdAt,
    finalizedAt: value.finalizedAt,
    roots,
    beforeFiles,
    afterFiles,
    entries,
    totalBytes: value.totalBytes,
  };
}

export class TurnSnapshotService {
  readonly #root: string;
  readonly #maxBytes: number;
  readonly #maxTurnsPerAgent: number;
  readonly #now: () => Date;
  readonly #index = new Map<string, string>();

  constructor(options: TurnSnapshotServiceOptions) {
    this.#root = resolve(options.snapshotsRoot);
    this.#maxBytes = options.maxBytes ?? DEFAULT_SNAPSHOT_MAX_BYTES;
    this.#maxTurnsPerAgent = options.maxTurnsPerAgent ?? DEFAULT_SNAPSHOT_MAX_TURNS_PER_AGENT;
    this.#now = options.now ?? (() => new Date());
    mkdirSync(this.#root, { recursive: true });
    this.#loadIndex();
  }

  #loadIndex(): void {
    this.#index.clear();
    if (!existsSync(this.#root)) return;
    for (const agentEntry of readdirSync(this.#root, { withFileTypes: true })) {
      if (!agentEntry.isDirectory()) continue;
      const agentDir = join(this.#root, agentEntry.name);
      for (const turnEntry of readdirSync(agentDir, { withFileTypes: true })) {
        if (!turnEntry.isDirectory()) continue;
        const turnDir = join(agentDir, turnEntry.name);
        const manifestPath = join(turnDir, "manifest.json");
        if (!existsSync(manifestPath)) continue;
        try {
          const manifest = parseManifest(readFileSync(manifestPath, "utf8"));
          if (manifest) {
            this.#index.set(manifest.snapshotId, turnDir);
          }
        } catch {
          // Skip unreadable manifests.
        }
      }
    }
  }

  #readManifest(snapshotId: string): { dir: string; manifest: SnapshotManifest } | null {
    const dir = this.#index.get(snapshotId);
    if (!dir) return null;
    const manifestPath = join(dir, "manifest.json");
    if (!existsSync(manifestPath)) return null;
    try {
      const manifest = parseManifest(readFileSync(manifestPath, "utf8"));
      return manifest ? { dir, manifest } : null;
    } catch {
      return null;
    }
  }

  #writeManifest(dir: string, manifest: SnapshotManifest): void {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  }

  readonly capturePreTurn = Effect.fn("TurnSnapshotService.capturePreTurn")(function* (
    this: TurnSnapshotService,
    input: {
      readonly agentId: string;
      readonly threadId: string;
      readonly turnId: string;
      readonly roots: readonly string[];
    },
  ): Effect.fn.Return<{ snapshotId: string }, TurnSnapshotError> {
    return yield* Effect.try({
      try: () => {
        const snapshotId = encodeSnapshotId(input.agentId, input.turnId);
        const dir = join(this.#root, safeSegment(input.agentId), safeSegment(input.turnId));
        const blobsDir = join(dir, "blobs");
        mkdirSync(blobsDir, { recursive: true });

        const realRoots = [
          ...new Set(input.roots.map(resolveExistingRoot).filter((item): item is string => item !== null)),
        ];
        const beforeFiles: FileRecord[] = [];
        for (const root of input.roots) {
          const realRoot = resolveExistingRoot(root);
          if (!realRoot) continue;
          for (const record of collectFiles(root, realRoot)) {
            const blobPath = join(blobsDir, record.hash);
            if (!existsSync(blobPath)) {
              copyFileSync(record.path, blobPath);
            }
            beforeFiles.push(record);
          }
        }

        const totalBytes = directoryBytes(dir);
        const manifest: SnapshotManifest = {
          snapshotId,
          agentId: input.agentId,
          threadId: input.threadId,
          turnId: input.turnId,
          createdAt: this.#now().toISOString(),
          finalizedAt: null,
          roots: realRoots,
          beforeFiles,
          afterFiles: [],
          entries: [],
          totalBytes,
        };
        this.#writeManifest(dir, manifest);
        this.#index.set(snapshotId, dir);
        return { snapshotId };
      },
      catch: (cause) =>
        new TurnSnapshotError({
          code: "io_error",
          message: cause instanceof Error ? cause.message : "Failed to capture pre-turn snapshot.",
        }),
    });
  });

  readonly finalizeTurnSnapshot = Effect.fn("TurnSnapshotService.finalizeTurnSnapshot")(function* (
    this: TurnSnapshotService,
    input: { readonly snapshotId: string; readonly changedPaths?: readonly string[] },
  ): Effect.fn.Return<TurnSnapshotSummary, TurnSnapshotError> {
    const found = this.#readManifest(input.snapshotId);
    if (!found) {
      return yield* new TurnSnapshotError({
        code: "snapshot_not_found",
        message: `Snapshot ${input.snapshotId} was not found.`,
      });
    }
    return yield* Effect.try({
      try: () => {
        const { dir, manifest } = found;
        const afterFiles: FileRecord[] = [];
        for (const root of manifest.roots) {
          const realRoot = resolveExistingRoot(root);
          if (!realRoot) continue;
          afterFiles.push(...collectFiles(root, realRoot));
        }
        const beforeMap = new Map(manifest.beforeFiles.map((record) => [record.path, record]));
        const afterMap = new Map(afterFiles.map((record) => [record.path, record]));
        const candidatePaths = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);
        if (input.changedPaths) {
          for (const candidate of input.changedPaths) {
            if (isContainedInRoots(candidate, manifest.roots)) candidatePaths.add(candidate);
          }
        }

        const entries: TurnSnapshotEntry[] = [];
        for (const filePath of [...candidatePaths].sort((a, b) => a.localeCompare(b))) {
          const before = beforeMap.get(filePath);
          const after = afterMap.get(filePath);
          if (before && after) {
            if (before.hash !== after.hash) {
              entries.push({
                path: filePath,
                kind: "modified",
                beforeHash: before.hash,
                afterHash: after.hash,
                sizeBytes: before.sizeBytes,
              });
            }
          } else if (before && !after) {
            entries.push({
              path: filePath,
              kind: "deleted",
              beforeHash: before.hash,
              afterHash: null,
              sizeBytes: before.sizeBytes,
            });
          } else if (!before && after) {
            entries.push({
              path: filePath,
              kind: "created",
              beforeHash: null,
              afterHash: after.hash,
              sizeBytes: after.sizeBytes,
            });
          }
        }

        const updated: SnapshotManifest = {
          ...manifest,
          finalizedAt: this.#now().toISOString(),
          afterFiles,
          entries,
          totalBytes: directoryBytes(dir),
        };
        this.#writeManifest(dir, updated);
        return summaryOf(updated);
      },
      catch: (cause) =>
        new TurnSnapshotError({
          code: "io_error",
          message: cause instanceof Error ? cause.message : "Failed to finalize turn snapshot.",
        }),
    });
  });

  readonly listTurnSnapshots = Effect.fn("TurnSnapshotService.listTurnSnapshots")(function* (
    this: TurnSnapshotService,
    agentId?: string,
  ) {
    return yield* Effect.sync(() => {
      const summaries: TurnSnapshotSummary[] = [];
      for (const snapshotId of this.#index.keys()) {
        const found = this.#readManifest(snapshotId);
        if (!found) continue;
        if (agentId !== undefined && found.manifest.agentId !== agentId) continue;
        summaries.push(summaryOf(found.manifest));
      }
      return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
  });

  readonly diffTurnSnapshot = Effect.fn("TurnSnapshotService.diffTurnSnapshot")(function* (
    this: TurnSnapshotService,
    snapshotId: string,
  ): Effect.fn.Return<TurnSnapshotDiff, TurnSnapshotError> {
    const found = this.#readManifest(snapshotId);
    if (!found) {
      return yield* new TurnSnapshotError({
        code: "snapshot_not_found",
        message: `Snapshot ${snapshotId} was not found.`,
      });
    }
    return {
      snapshot: summaryOf(found.manifest),
      entries: found.manifest.entries,
    };
  });

  readonly rollbackTurn = Effect.fn("TurnSnapshotService.rollbackTurn")(function* (
    this: TurnSnapshotService,
    input: { readonly snapshotId: string; readonly paths?: readonly string[]; readonly force?: boolean },
  ): Effect.fn.Return<TurnRollbackResult, TurnSnapshotError> {
    const found = this.#readManifest(input.snapshotId);
    if (!found) {
      return yield* new TurnSnapshotError({
        code: "snapshot_not_found",
        message: `Snapshot ${input.snapshotId} was not found.`,
      });
    }
    const { dir, manifest } = found;
    const blobsDir = join(dir, "blobs");
    const entryMap = new Map(manifest.entries.map((entry) => [entry.path, entry]));
    const requestedPaths = input.paths ? [...input.paths] : manifest.entries.map((entry) => entry.path);
    const conflicts: string[] = [];

    for (const targetPath of requestedPaths) {
      if (!isTargetSafeForWrite(targetPath, manifest.roots)) {
        conflicts.push(targetPath);
        continue;
      }
      const entry = entryMap.get(targetPath);
      if (!entry) continue;
      if (!input.force) {
        const currentHash = fileHashIfExists(targetPath);
        if (currentHash !== entry.afterHash) {
          conflicts.push(targetPath);
        }
      }
    }

    if (conflicts.length > 0) {
      return {
        status: "conflict" as const,
        restored: [],
        removed: [],
        conflicts,
      };
    }

    const restored: string[] = [];
    const removed: string[] = [];
    for (const targetPath of requestedPaths) {
      const entry = entryMap.get(targetPath);
      if (!entry) continue;
      if (entry.kind === "created") {
        if (existsSync(targetPath)) {
          rmSync(targetPath, { force: true });
          removed.push(targetPath);
        }
      } else if (entry.beforeHash !== null) {
        const blobPath = join(blobsDir, entry.beforeHash);
        if (!existsSync(blobPath)) {
          return yield* new TurnSnapshotError({
            code: "invalid_snapshot",
            message: `Snapshot blob missing for ${relative(manifest.roots[0] ?? "", targetPath) || targetPath}.`,
          });
        }
        mkdirSync(dirname(targetPath), { recursive: true });
        copyFileSync(blobPath, targetPath);
        restored.push(targetPath);
      }
    }

    return {
      status: "restored" as const,
      restored,
      removed,
      conflicts: [],
    };
  });

  readonly pruneSnapshots = Effect.fn("TurnSnapshotService.pruneSnapshots")(function* (
    this: TurnSnapshotService,
    options?: { readonly maxBytes?: number; readonly maxTurnsPerAgent?: number },
  ) {
    return yield* Effect.sync(() => {
      const maxBytes = options?.maxBytes ?? this.#maxBytes;
      const maxTurnsPerAgent = options?.maxTurnsPerAgent ?? this.#maxTurnsPerAgent;
      const all: { snapshotId: string; dir: string; manifest: SnapshotManifest; bytes: number }[] = [];
      for (const [snapshotId, dir] of this.#index.entries()) {
        const found = this.#readManifest(snapshotId);
        if (!found) continue;
        all.push({ snapshotId, dir, manifest: found.manifest, bytes: directoryBytes(dir) });
      }
      all.sort((a, b) => a.manifest.createdAt.localeCompare(b.manifest.createdAt));

      let removedCount = 0;
      let freedBytes = 0;
      const remaining: typeof all = [];
      const countsByAgent = new Map<string, number>();
      for (const item of all) {
        countsByAgent.set(item.manifest.agentId, (countsByAgent.get(item.manifest.agentId) ?? 0) + 1);
      }

      const drop = (item: (typeof all)[number]) => {
        rmSync(item.dir, { recursive: true, force: true });
        this.#index.delete(item.snapshotId);
        removedCount += 1;
        freedBytes += item.bytes;
        countsByAgent.set(item.manifest.agentId, Math.max(0, (countsByAgent.get(item.manifest.agentId) ?? 1) - 1));
      };

      for (const item of all) {
        const agentCount = countsByAgent.get(item.manifest.agentId) ?? 0;
        if (agentCount > maxTurnsPerAgent) {
          drop(item);
        } else {
          remaining.push(item);
        }
      }

      let totalBytes = remaining.reduce((sum, item) => sum + item.bytes, 0);
      for (const item of remaining) {
        if (totalBytes <= maxBytes) break;
        drop(item);
        totalBytes -= item.bytes;
      }

      return { removedCount, freedBytes };
    });
  });
}
