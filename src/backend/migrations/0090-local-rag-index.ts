import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 90,
  name: "local-rag-index",
  up: (db) =>
    db.exec(`
      CREATE TABLE IF NOT EXISTS rag_sources (
        source_id TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('server', 'agent')),
        owner_id TEXT,
        root_path TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
        last_indexed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS rag_sources_scope_owner
        ON rag_sources(scope, owner_id, enabled);

      CREATE TABLE IF NOT EXISTS rag_documents (
        doc_id TEXT PRIMARY KEY NOT NULL,
        source_id TEXT NOT NULL REFERENCES rag_sources(source_id) ON DELETE CASCADE,
        rel_path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        byte_size INTEGER NOT NULL,
        UNIQUE(source_id, rel_path)
      );
      CREATE INDEX IF NOT EXISTS rag_documents_source
        ON rag_documents(source_id);

      CREATE TABLE IF NOT EXISTS rag_chunks (
        chunk_id TEXT PRIMARY KEY NOT NULL,
        doc_id TEXT NOT NULL REFERENCES rag_documents(doc_id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
        text TEXT NOT NULL,
        embedding_blob BLOB,
        embedding_model TEXT,
        UNIQUE(doc_id, ordinal)
      );
      CREATE INDEX IF NOT EXISTS rag_chunks_doc
        ON rag_chunks(doc_id);

      CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks_fts USING fts5(
        text,
        content='rag_chunks',
        content_rowid='rowid'
      );

      CREATE TRIGGER IF NOT EXISTS rag_chunks_fts_insert
      AFTER INSERT ON rag_chunks BEGIN
        INSERT INTO rag_chunks_fts(rowid, text) VALUES (new.rowid, new.text);
      END;

      CREATE TRIGGER IF NOT EXISTS rag_chunks_fts_delete
      AFTER DELETE ON rag_chunks BEGIN
        INSERT INTO rag_chunks_fts(rag_chunks_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
      END;

      CREATE TRIGGER IF NOT EXISTS rag_chunks_fts_update
      AFTER UPDATE OF text ON rag_chunks BEGIN
        INSERT INTO rag_chunks_fts(rag_chunks_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
        INSERT INTO rag_chunks_fts(rowid, text) VALUES (new.rowid, new.text);
      END;
    `),
};
