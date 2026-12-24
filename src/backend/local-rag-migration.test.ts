// @vitest-environment node

import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { databaseRows, requiredStringColumn } from "./database/database-rows";
import { openHarnessDatabase } from "./migration-harness";
import { migrateOpenBotDatabase } from "./openbot-database-schema";

const connections: DatabaseSync[] = [];
afterEach(() => {
  for (const db of connections.splice(0)) db.close();
});

function openMigratedDatabase(): DatabaseSync {
  const db = openHarnessDatabase();
  connections.push(db);
  db.exec("PRAGMA foreign_keys = ON;");
  migrateOpenBotDatabase(db, { appliedAt: "2026-12-24T00:00:00.000Z" });
  return db;
}

describe("migration 0090 local-rag-index", () => {
  it("creates rag_sources, rag_documents, rag_chunks, and rag_chunks_fts", () => {
    const db = openMigratedDatabase();
    const tables = databaseRows(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('rag_sources', 'rag_documents', 'rag_chunks', 'rag_chunks_fts') ORDER BY name",
        )
        .all(),
    ).map((row) => requiredStringColumn(row, "name"));
    expect(tables).toEqual(["rag_chunks", "rag_chunks_fts", "rag_documents", "rag_sources"]);
  });

  it("enforces CHECK constraints, unique paths, and cascades deletes from rag_sources to chunks", () => {
    const db = openMigratedDatabase();
    const now = "2026-12-24T00:00:00.000Z";

    expect(() =>
      db
        .prepare(
          "INSERT INTO rag_sources (source_id, scope, owner_id, root_path, enabled, last_indexed_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run("src-bad", "team", "owner-1", "/docs", 1, null),
    ).toThrow();

    expect(() =>
      db
        .prepare(
          "INSERT INTO rag_sources (source_id, scope, owner_id, root_path, enabled, last_indexed_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run("src-bad-2", "server", "owner-1", "/docs", 2, null),
    ).toThrow();

    db.prepare(
      "INSERT INTO rag_sources (source_id, scope, owner_id, root_path, enabled, last_indexed_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("src-1", "agent", "agent-1", "/docs", 1, now);

    db.prepare(
      "INSERT INTO rag_documents (doc_id, source_id, rel_path, sha256, mtime_ms, byte_size) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("doc-1", "src-1", "guide.md", "abc123", 1000, 512);

    expect(() =>
      db
        .prepare(
          "INSERT INTO rag_documents (doc_id, source_id, rel_path, sha256, mtime_ms, byte_size) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run("doc-dup", "src-1", "guide.md", "def456", 2000, 600),
    ).toThrow();

    db.prepare(
      "INSERT INTO rag_chunks (chunk_id, doc_id, ordinal, text, embedding_blob, embedding_model) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("chk-1", "doc-1", 0, "OpenBot supports local hybrid knowledge retrieval", null, null);

    db.prepare("DELETE FROM rag_sources WHERE source_id = ?").run("src-1");
    expect(databaseRows(db.prepare("SELECT doc_id FROM rag_documents").all())).toHaveLength(0);
    expect(databaseRows(db.prepare("SELECT chunk_id FROM rag_chunks").all())).toHaveLength(0);
  });

  it("supports FTS5 BM25 search via triggers on rag_chunks", () => {
    const db = openMigratedDatabase();
    db.prepare(
      "INSERT INTO rag_sources (source_id, scope, owner_id, root_path, enabled, last_indexed_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("src-1", "server", null, "/kb", 1, null);
    db.prepare(
      "INSERT INTO rag_documents (doc_id, source_id, rel_path, sha256, mtime_ms, byte_size) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("doc-1", "src-1", "arch.md", "sha1", 100, 200);
    db.prepare(
      "INSERT INTO rag_chunks (chunk_id, doc_id, ordinal, text, embedding_blob, embedding_model) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("chk-1", "doc-1", 0, "Reciprocal Rank Fusion combines BM25 lexical scores with cosine vectors", null, null);

    const hits = databaseRows(
      db
        .prepare(
          "SELECT c.chunk_id, bm25(rag_chunks_fts) AS rank FROM rag_chunks_fts JOIN rag_chunks c ON c.rowid = rag_chunks_fts.rowid WHERE rag_chunks_fts MATCH ? ORDER BY rank",
        )
        .all("reciprocal"),
    );
    expect(hits).toHaveLength(1);
    expect(requiredStringColumn(hits[0] ?? {}, "chunk_id")).toBe("chk-1");

    db.prepare("DELETE FROM rag_chunks WHERE chunk_id = ?").run("chk-1");
    const afterDelete = databaseRows(
      db.prepare("SELECT rowid FROM rag_chunks_fts WHERE rag_chunks_fts MATCH ?").all("reciprocal"),
    );
    expect(afterDelete).toHaveLength(0);
  });
});
