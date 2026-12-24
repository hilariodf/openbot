// @vitest-environment node

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { TurnSnapshotService } from "./turn-snapshot-service";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createDirs() {
  const base = mkdtempSync(join(tmpdir(), "openbot-snap-"));
  tempDirs.push(base);
  const workspace = join(base, "workspace");
  const snapshotsRoot = join(base, "snapshots");
  const outside = join(base, "outside");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(snapshotsRoot, { recursive: true });
  mkdirSync(outside, { recursive: true });
  return { base, workspace, snapshotsRoot, outside };
}

describe("TurnSnapshotService", () => {
  it("captures modified and deleted files and restores exact bytes on rollback", async () => {
    const { workspace, snapshotsRoot } = createDirs();
    const modifiedFile = join(workspace, "app.ts");
    const deletedFile = join(workspace, "notes.bin");
    const originalText = Buffer.from("export const version = 1;\n", "utf8");
    const originalBytes = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]);
    writeFileSync(modifiedFile, originalText);
    writeFileSync(deletedFile, originalBytes);

    const service = new TurnSnapshotService({ snapshotsRoot });
    const { snapshotId } = await Effect.runPromise(
      service.capturePreTurn({
        agentId: "agent-1",
        threadId: "thread-1",
        turnId: "turn-1",
        roots: [workspace],
      }),
    );

    writeFileSync(modifiedFile, "export const version = 2;\n", "utf8");
    rmSync(deletedFile);

    const summary = await Effect.runPromise(service.finalizeTurnSnapshot({ snapshotId }));
    expect(summary.modifiedCount).toBe(1);
    expect(summary.deletedCount).toBe(1);

    const diff = await Effect.runPromise(service.diffTurnSnapshot(snapshotId));
    expect(diff.entries.map((entry) => entry.kind).sort()).toEqual(["deleted", "modified"]);

    const result = await Effect.runPromise(service.rollbackTurn({ snapshotId }));
    expect(result.status).toBe("restored");
    expect(readFileSync(modifiedFile)).toEqual(originalText);
    expect(readFileSync(deletedFile)).toEqual(originalBytes);
  });

  it("removes files created exclusively during the turn", async () => {
    const { workspace, snapshotsRoot } = createDirs();
    const service = new TurnSnapshotService({ snapshotsRoot });
    const { snapshotId } = await Effect.runPromise(
      service.capturePreTurn({
        agentId: "agent-1",
        threadId: "thread-1",
        turnId: "turn-2",
        roots: [workspace],
      }),
    );

    const createdFile = join(workspace, "generated.txt");
    writeFileSync(createdFile, "new output\n", "utf8");

    const summary = await Effect.runPromise(service.finalizeTurnSnapshot({ snapshotId }));
    expect(summary.createdCount).toBe(1);

    const result = await Effect.runPromise(service.rollbackTurn({ snapshotId }));
    expect(result.status).toBe("restored");
    expect(existsSync(createdFile)).toBe(false);
  });

  it("refuses rollback with conflict when file was edited after the turn unless force=true", async () => {
    const { workspace, snapshotsRoot } = createDirs();
    const target = join(workspace, "config.json");
    writeFileSync(target, '{"mode":"v1"}\n', "utf8");

    const service = new TurnSnapshotService({ snapshotsRoot });
    const { snapshotId } = await Effect.runPromise(
      service.capturePreTurn({
        agentId: "agent-1",
        threadId: "thread-1",
        turnId: "turn-3",
        roots: [workspace],
      }),
    );

    writeFileSync(target, '{"mode":"v2"}\n', "utf8");
    await Effect.runPromise(service.finalizeTurnSnapshot({ snapshotId }));

    // Manual edit after turn completed.
    writeFileSync(target, '{"mode":"manual-edit"}\n', "utf8");

    const conflict = await Effect.runPromise(service.rollbackTurn({ snapshotId }));
    expect(conflict.status).toBe("conflict");
    expect(conflict.conflicts).toContain(target);
    expect(readFileSync(target, "utf8")).toBe('{"mode":"manual-edit"}\n');

    const forced = await Effect.runPromise(service.rollbackTurn({ snapshotId, force: true }));
    expect(forced.status).toBe("restored");
    expect(readFileSync(target, "utf8")).toBe('{"mode":"v1"}\n');
  });

  it("rejects symlinks escaping workspace writable roots", async () => {
    const { workspace, snapshotsRoot, outside } = createDirs();
    const secretFile = join(outside, "secret.txt");
    writeFileSync(secretFile, "top-secret", "utf8");
    const linkPath = join(workspace, "escape-link.txt");
    symlinkSync(secretFile, linkPath);

    const service = new TurnSnapshotService({ snapshotsRoot });
    const { snapshotId } = await Effect.runPromise(
      service.capturePreTurn({
        agentId: "agent-1",
        threadId: "thread-1",
        turnId: "turn-4",
        roots: [workspace],
      }),
    );

    const diff = await Effect.runPromise(service.diffTurnSnapshot(snapshotId));
    expect(diff.entries.some((entry) => entry.path === linkPath)).toBe(false);

    const result = await Effect.runPromise(service.rollbackTurn({ snapshotId, paths: [secretFile], force: true }));
    expect(result.status).toBe("conflict");
    expect(result.conflicts).toContain(secretFile);
    expect(readFileSync(secretFile, "utf8")).toBe("top-secret");
  });

  it("prunes oldest snapshots when exceeding maxBytes", async () => {
    const { workspace, snapshotsRoot } = createDirs();
    const dataFile = join(workspace, "payload.txt");
    let tick = Date.parse("2026-12-24T00:00:00.000Z");
    const service = new TurnSnapshotService({
      snapshotsRoot,
      maxBytes: 2_200,
      maxTurnsPerAgent: 10,
      now: () => {
        tick += 1_000;
        return new Date(tick);
      },
    });

    writeFileSync(dataFile, "A".repeat(1_000), "utf8");
    const first = await Effect.runPromise(
      service.capturePreTurn({ agentId: "agent-1", threadId: "t1", turnId: "turn-a", roots: [workspace] }),
    );
    await Effect.runPromise(service.finalizeTurnSnapshot({ snapshotId: first.snapshotId }));

    writeFileSync(dataFile, "B".repeat(1_000), "utf8");
    const second = await Effect.runPromise(
      service.capturePreTurn({ agentId: "agent-1", threadId: "t1", turnId: "turn-b", roots: [workspace] }),
    );
    await Effect.runPromise(service.finalizeTurnSnapshot({ snapshotId: second.snapshotId }));

    const pruned = await Effect.runPromise(service.pruneSnapshots({ maxBytes: 2_200, maxTurnsPerAgent: 10 }));
    expect(pruned.removedCount).toBeGreaterThanOrEqual(1);
    expect(pruned.freedBytes).toBeGreaterThan(0);

    const remaining = await Effect.runPromise(service.listTurnSnapshots("agent-1"));
    expect(remaining.some((item) => item.snapshotId === first.snapshotId)).toBe(false);
    expect(remaining.some((item) => item.snapshotId === second.snapshotId)).toBe(true);
  });
});
