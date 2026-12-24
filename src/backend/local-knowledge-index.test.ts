// @vitest-environment node

import { mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { type EmbeddingProvider, EmbeddingUnavailableError, LocalKnowledgeIndex } from "./local-knowledge-index";
import { openHarnessDatabase } from "./migration-harness";
import { migrateOpenBotDatabase } from "./openbot-database-schema";

const connections: DatabaseSync[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const db of connections.splice(0)) db.close();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function createDb(): DatabaseSync {
  const db = openHarnessDatabase();
  connections.push(db);
  db.exec("PRAGMA foreign_keys = ON;");
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return db;
}

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Deterministic 3-dim embedding for tests: [billing, rollback, rag] */
const fakeEmbedder: EmbeddingProvider = {
  model: "test-3d",
  embedTexts: (texts) =>
    Effect.succeed(
      texts.map((text) => {
        const lower = text.toLowerCase();
        const billing = lower.includes("invoice") || lower.includes("budget") || lower.includes("cost") ? 1 : 0;
        const rollback = lower.includes("undo") || lower.includes("snapshot") || lower.includes("revert") ? 1 : 0;
        const rag = lower.includes("fusion") || lower.includes("embedding") || lower.includes("vector") ? 1 : 0;
        return new Float32Array([billing, rollback, rag]);
      }),
    ),
};

const unavailableEmbedder: EmbeddingProvider = {
  model: "missing-onnx",
  embedTexts: () => Effect.fail(new EmbeddingUnavailableError({ reason: "ONNX model not downloaded" })),
};

describe("LocalKnowledgeIndex", () => {
  it("ranks semantic and lexical matches via Reciprocal Rank Fusion", async () => {
    const db = createDb();
    const docsDir = makeTempDir("openbot-rag-docs-");
    writeFileSync(join(docsDir, "finance.md"), "Monthly budget policies cap invoice cost automatically.", "utf8");
    writeFileSync(join(docsDir, "snapshots.md"), "Undo a turn with snapshot restore and conflict detection.", "utf8");
    writeFileSync(join(docsDir, "search.md"), "Hybrid search blends lexical BM25 with vector embeddings.", "utf8");

    const index = new LocalKnowledgeIndex({ connection: db }, { embedder: fakeEmbedder });
    const source = index.upsertSource({
      scope: "agent",
      ownerId: "agent-1",
      rootPath: docsDir,
      enabled: true,
    });

    const stats = await Effect.runPromise(index.indexSource(source.sourceId));
    expect(stats.added).toBe(3);
    expect(stats.updated).toBe(0);
    expect(stats.removed).toBe(0);
    expect(stats.embeddingMode).toBe("hybrid");

    // Query matches "snapshot" lexically and "undo/revert" semantically
    const result = await Effect.runPromise(
      index.searchKnowledge({ agentId: "agent-1", query: "undo snapshot", limit: 3 }),
    );
    expect(result.mode).toBe("hybrid");
    expect(result.hits[0]?.relPath).toBe("snapshots.md");
    expect(result.hits[0]?.matchedBy).toContain("fts");
    expect(result.hits[0]?.matchedBy).toContain("vector");
  });

  it("falls back gracefully to fts-only when embedding host is unavailable", async () => {
    const db = createDb();
    const docsDir = makeTempDir("openbot-rag-fallback-");
    writeFileSync(join(docsDir, "architecture.md"), "Zero-trust action policies quarantine mutated MCP tools.", "utf8");

    const index = new LocalKnowledgeIndex({ connection: db }, { embedder: unavailableEmbedder });
    const source = index.upsertSource({
      scope: "server",
      ownerId: null,
      rootPath: docsDir,
      enabled: true,
    });

    const stats = await Effect.runPromise(index.indexSource(source.sourceId));
    expect(stats.added).toBe(1);
    expect(stats.embeddingMode).toBe("fts-only");

    const result = await Effect.runPromise(
      index.searchKnowledge({ agentId: "any-agent", query: "quarantine MCP", limit: 5 }),
    );
    expect(result.mode).toBe("fts-only");
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]?.relPath).toBe("architecture.md");
    expect(result.hits[0]?.matchedBy).toEqual(["fts"]);
  });

  it("skips unchanged files based on sha256 and removes deleted files", async () => {
    const db = createDb();
    const docsDir = makeTempDir("openbot-rag-incr-");
    const keepPath = join(docsDir, "keep.md");
    const dropPath = join(docsDir, "drop.md");
    writeFileSync(keepPath, "Stable knowledge document about OpenBot worktrees.", "utf8");
    writeFileSync(dropPath, "Temporary release note that will be deleted.", "utf8");

    const index = new LocalKnowledgeIndex({ connection: db }, { embedder: fakeEmbedder });
    const source = index.upsertSource({ scope: "server", ownerId: null, rootPath: docsDir, enabled: true });

    const first = await Effect.runPromise(index.indexSource(source.sourceId));
    expect(first).toMatchObject({ added: 2, updated: 0, removed: 0 });

    const second = await Effect.runPromise(index.indexSource(source.sourceId));
    expect(second).toMatchObject({ added: 0, updated: 0, removed: 0 });

    writeFileSync(keepPath, "Updated knowledge document about OpenBot worktrees and diff review.", "utf8");
    unlinkSync(dropPath);

    const third = await Effect.runPromise(index.indexSource(source.sourceId));
    expect(third).toMatchObject({ added: 0, updated: 1, removed: 1 });

    const deletedSearch = await Effect.runPromise(
      index.searchKnowledge({ agentId: "agent-1", query: "Temporary release note", limit: 5 }),
    );
    expect(deletedSearch.hits).toHaveLength(0);
  });

  it("ignores symlinks escaping rootPath and redacts secrets in search hits", async () => {
    const db = createDb();
    const docsDir = makeTempDir("openbot-rag-sec-");
    const outsideDir = makeTempDir("openbot-rag-outside-");
    const outsideFile = join(outsideDir, "outside.md");
    writeFileSync(outsideFile, "secret outside token outsidekeyword", "utf8");
    symlinkSync(outsideFile, join(docsDir, "escape.md"));
    writeFileSync(
      join(docsDir, "config.md"),
      "Provider setup uses OPENAI_API_KEY=sk-proj-1234567890abcdef1234567890abcdef for testing.",
      "utf8",
    );

    const index = new LocalKnowledgeIndex({ connection: db }, { embedder: unavailableEmbedder });
    const source = index.upsertSource({ scope: "server", ownerId: null, rootPath: docsDir, enabled: true });
    const stats = await Effect.runPromise(index.indexSource(source.sourceId));
    expect(stats.added).toBe(1);

    const escapeHit = await Effect.runPromise(
      index.searchKnowledge({ agentId: "agent-1", query: "outsidekeyword", limit: 5 }),
    );
    expect(escapeHit.hits).toHaveLength(0);

    const configHit = await Effect.runPromise(
      index.searchKnowledge({ agentId: "agent-1", query: "Provider setup", limit: 5 }),
    );
    expect(configHit.hits).toHaveLength(1);
    expect(configHit.hits[0]?.text).not.toContain("sk-proj-1234567890abcdef1234567890abcdef");
  });
});
