import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  type IndexRagSourceResult,
  type KnowledgeHit,
  type KnowledgeSearchInput,
  type KnowledgeSearchResult,
  LOCAL_RAG_LIMITS,
  type RagScope,
  type RagSource,
  type UpsertRagSourceInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { redactSecrets } from "@openbot/logging";
import { Effect, Result, Schema } from "effect";
import {
  databaseRow,
  databaseRows,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database/database-rows";
import { isPathInside } from "./path-containment";

export class EmbeddingUnavailableError extends Schema.TaggedError<EmbeddingUnavailableError>()(
  "EmbeddingUnavailableError",
  { reason: Schema.String },
) {}

export interface EmbeddingProvider {
  readonly model: string;
  embedTexts(texts: readonly string[]): Effect.Effect<readonly Float32Array[], EmbeddingUnavailableError>;
}

export interface LocalKnowledgeIndexOptions {
  readonly embedder?: EmbeddingProvider | undefined;
  readonly now?: (() => Date) | undefined;
  readonly chunkSize?: number | undefined;
  readonly chunkOverlap?: number | undefined;
}

const DEFAULT_CHUNK_SIZE = 800;
const DEFAULT_CHUNK_OVERLAP = 100;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const RRF_K = 60;

const INDEXABLE_EXTENSIONS = new Set([
  ".md",
  ".mdx",
  ".txt",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".py",
  ".rs",
  ".go",
  ".sql",
  ".html",
  ".css",
]);

const SKIPPED_DIRS = new Set(["node_modules", ".git", "dist", "out", "build", ".next"]);

function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function encodeEmbedding(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer.slice(vec.byteOffset, vec.byteOffset + vec.byteLength));
}

function decodeEmbedding(value: unknown): Float32Array | null {
  if (!(value instanceof Uint8Array) || value.byteLength === 0 || value.byteLength % 4 !== 0) {
    return null;
  }
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return new Float32Array(copy.buffer);
}

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function chunkText(text: string, size: number, overlap: number): string[] {
  const normalized = text.trim();
  if (normalized.length === 0) return [];
  if (normalized.length <= size) return [normalized];
  const chunks: string[] = [];
  let start = 0;
  const step = Math.max(1, size - overlap);
  while (start < normalized.length) {
    const end = Math.min(normalized.length, start + size);
    const slice = normalized.slice(start, end).trim();
    if (slice.length > 0) chunks.push(slice);
    if (end >= normalized.length) break;
    start += step;
  }
  return chunks;
}

function buildFtsQuery(raw: string): string | null {
  const terms = raw
    .split(/[^\p{L}\p{N}_]+/u)
    .map((term) => term.trim())
    .filter((term) => term.length >= 2)
    .slice(0, 12);
  if (terms.length === 0) return null;
  return terms.map((term) => `"${term.replaceAll('"', "")}"`).join(" OR ");
}

function parseSourceRow(raw: unknown): RagSource {
  const row = databaseRow(raw);
  if (!row) throw new Error("Invalid RAG source row.");
  const scopeRaw = requiredStringColumn(row, "scope");
  const scope: RagScope = scopeRaw === "agent" ? "agent" : "server";
  return {
    sourceId: requiredStringColumn(row, "source_id"),
    scope,
    ownerId: optionalStringColumn(row, "owner_id"),
    rootPath: requiredStringColumn(row, "root_path"),
    enabled: requiredNumberColumn(row, "enabled") === 1,
    lastIndexedAt: optionalStringColumn(row, "last_indexed_at"),
  };
}

async function collectFiles(rootReal: string, currentDir: string, out: string[]): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      try {
        const targetReal = await realpath(fullPath);
        if (!isPathInside(rootReal, targetReal)) continue;
        const targetStat = await stat(targetReal);
        if (targetStat.isFile() && INDEXABLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
          if (targetStat.size <= MAX_FILE_BYTES) out.push(targetReal);
        }
      } catch {
        continue;
      }
      continue;
    }
    if (entry.isDirectory()) {
      await collectFiles(rootReal, fullPath, out);
      continue;
    }
    if (entry.isFile() && INDEXABLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      const info = await stat(fullPath);
      if (info.size <= MAX_FILE_BYTES) out.push(fullPath);
    }
  }
}

export class LocalKnowledgeIndex {
  readonly #connection: DatabaseSync;
  readonly #embedder: EmbeddingProvider | undefined;
  readonly #now: () => Date;
  readonly #chunkSize: number;
  readonly #chunkOverlap: number;

  constructor(database: { readonly connection: DatabaseSync }, options: LocalKnowledgeIndexOptions = {}) {
    this.#connection = database.connection;
    this.#embedder = options.embedder;
    this.#now = options.now ?? (() => new Date());
    this.#chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
    this.#chunkOverlap = options.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;
  }

  listSources(): RagSource[] {
    return databaseRows(
      this.#connection
        .prepare(
          "SELECT source_id, scope, owner_id, root_path, enabled, last_indexed_at FROM rag_sources ORDER BY scope, root_path",
        )
        .all(),
    ).map(parseSourceRow);
  }

  getSource(sourceId: string): RagSource | null {
    const raw = this.#connection
      .prepare(
        "SELECT source_id, scope, owner_id, root_path, enabled, last_indexed_at FROM rag_sources WHERE source_id = ?",
      )
      .get(sourceId);
    return raw === undefined ? null : parseSourceRow(raw);
  }

  upsertSource(input: UpsertRagSourceInput): RagSource {
    const sourceId = input.sourceId ?? `rag-${randomUUID()}`;
    const ownerId = input.scope === "server" ? null : input.ownerId;
    this.#connection
      .prepare(
        `INSERT INTO rag_sources (source_id, scope, owner_id, root_path, enabled, last_indexed_at)
         VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(source_id) DO UPDATE SET
           scope = excluded.scope,
           owner_id = excluded.owner_id,
           root_path = excluded.root_path,
           enabled = excluded.enabled`,
      )
      .run(sourceId, input.scope, ownerId, input.rootPath, input.enabled ? 1 : 0);
    const saved = this.getSource(sourceId);
    if (!saved) throw new Error(`Failed to persist RAG source ${sourceId}.`);
    return saved;
  }

  deleteSource(sourceId: string): boolean {
    // Delete chunks explicitly first so FTS5 AFTER DELETE triggers always fire even with FK cascade.
    this.#connection
      .prepare("DELETE FROM rag_chunks WHERE doc_id IN (SELECT doc_id FROM rag_documents WHERE source_id = ?)")
      .run(sourceId);
    const result = this.#connection.prepare("DELETE FROM rag_sources WHERE source_id = ?").run(sourceId);
    return Number(result.changes) > 0;
  }

  indexSource(sourceId: string): Effect.Effect<IndexRagSourceResult, Error> {
    return Effect.tryPromise({
      try: async () => {
        const source = this.getSource(sourceId);
        if (!source) throw new Error(`RAG source not found: ${sourceId}`);
        const rootReal = await realpath(source.rootPath);
        const files: string[] = [];
        await collectFiles(rootReal, rootReal, files);

        const existingRows = databaseRows(
          this.#connection
            .prepare("SELECT doc_id, rel_path, sha256 FROM rag_documents WHERE source_id = ?")
            .all(sourceId),
        );
        const existingByPath = new Map<string, { docId: string; sha256: string }>();
        for (const row of existingRows) {
          existingByPath.set(requiredStringColumn(row, "rel_path"), {
            docId: requiredStringColumn(row, "doc_id"),
            sha256: requiredStringColumn(row, "sha256"),
          });
        }

        const seenPaths = new Set<string>();
        let added = 0;
        let updated = 0;
        let removed = 0;
        let embeddingMode: "hybrid" | "fts-only" = this.#embedder ? "hybrid" : "fts-only";

        for (const filePath of files) {
          if (!isPathInside(rootReal, filePath)) continue;
          const relPath = relative(rootReal, filePath).replaceAll("\\", "/");
          seenPaths.add(relPath);
          const content = await readFile(filePath, "utf8");
          if (content.includes("\0")) continue;
          const sha256 = sha256Hex(content);
          const existing = existingByPath.get(relPath);
          if (existing && existing.sha256 === sha256) continue;

          const fileStat = await stat(filePath);
          const chunks = chunkText(content, this.#chunkSize, this.#chunkOverlap);
          let vectors: readonly Float32Array[] | null = null;
          let embeddingModel: string | null = null;

          if (this.#embedder && embeddingMode === "hybrid" && chunks.length > 0) {
            const embedded = await Effect.runPromise(Effect.result(this.#embedder.embedTexts(chunks)));
            if (Result.isFailure(embedded)) {
              embeddingMode = "fts-only";
            } else {
              vectors = embedded.success;
              embeddingModel = this.#embedder.model;
            }
          }

          const docId = existing?.docId ?? `doc-${randomUUID()}`;
          if (existing) {
            this.#connection.prepare("DELETE FROM rag_chunks WHERE doc_id = ?").run(docId);
            this.#connection
              .prepare("UPDATE rag_documents SET sha256 = ?, mtime_ms = ?, byte_size = ? WHERE doc_id = ?")
              .run(sha256, Math.round(fileStat.mtimeMs), fileStat.size, docId);
            updated += 1;
          } else {
            this.#connection
              .prepare(
                "INSERT INTO rag_documents (doc_id, source_id, rel_path, sha256, mtime_ms, byte_size) VALUES (?, ?, ?, ?, ?, ?)",
              )
              .run(docId, sourceId, relPath, sha256, Math.round(fileStat.mtimeMs), fileStat.size);
            added += 1;
          }

          const insertChunk = this.#connection.prepare(
            "INSERT INTO rag_chunks (chunk_id, doc_id, ordinal, text, embedding_blob, embedding_model) VALUES (?, ?, ?, ?, ?, ?)",
          );
          for (let ordinal = 0; ordinal < chunks.length; ordinal += 1) {
            const text = chunks[ordinal];
            if (text === undefined) continue;
            const vec = vectors?.[ordinal];
            insertChunk.run(
              `chk-${randomUUID()}`,
              docId,
              ordinal,
              text,
              vec ? encodeEmbedding(vec) : null,
              vec ? embeddingModel : null,
            );
          }
        }

        for (const [relPath, doc] of existingByPath.entries()) {
          if (seenPaths.has(relPath)) continue;
          this.#connection.prepare("DELETE FROM rag_chunks WHERE doc_id = ?").run(doc.docId);
          this.#connection.prepare("DELETE FROM rag_documents WHERE doc_id = ?").run(doc.docId);
          removed += 1;
        }

        this.#connection
          .prepare("UPDATE rag_sources SET last_indexed_at = ? WHERE source_id = ?")
          .run(this.#now().toISOString(), sourceId);

        return { sourceId, added, updated, removed, embeddingMode };
      },
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    });
  }

  searchKnowledge(input: KnowledgeSearchInput): Effect.Effect<KnowledgeSearchResult, Error> {
    return Effect.tryPromise({
      try: async () => {
        const limit = Math.max(1, Math.min(input.limit ?? 8, LOCAL_RAG_LIMITS.maxHits));
        const candidateLimit = Math.max(limit * 4, 24);

        const ftsScores = new Map<string, number>();
        const hitMeta = new Map<
          string,
          {
            chunkId: string;
            docId: string;
            sourceId: string;
            relPath: string;
            text: string;
            matchedBy: Set<"fts" | "vector">;
          }
        >();

        const ftsQuery = buildFtsQuery(input.query);
        if (ftsQuery !== null) {
          const rows = databaseRows(
            this.#connection
              .prepare(
                `SELECT c.chunk_id, c.doc_id, d.source_id, d.rel_path, c.text, bm25(rag_chunks_fts) AS rank
                 FROM rag_chunks_fts
                 JOIN rag_chunks c ON c.rowid = rag_chunks_fts.rowid
                 JOIN rag_documents d ON d.doc_id = c.doc_id
                 JOIN rag_sources s ON s.source_id = d.source_id
                 WHERE s.enabled = 1
                   AND (s.scope = 'server' OR (s.scope = 'agent' AND s.owner_id = ?))
                   AND rag_chunks_fts MATCH ?
                 ORDER BY rank ASC
                 LIMIT ?`,
              )
              .all(input.agentId, ftsQuery, candidateLimit),
          );
          rows.forEach((row, index) => {
            const chunkId = requiredStringColumn(row, "chunk_id");
            ftsScores.set(chunkId, 1 / (RRF_K + index + 1));
            const entry = hitMeta.get(chunkId) ?? {
              chunkId,
              docId: requiredStringColumn(row, "doc_id"),
              sourceId: requiredStringColumn(row, "source_id"),
              relPath: requiredStringColumn(row, "rel_path"),
              text: requiredStringColumn(row, "text"),
              matchedBy: new Set<"fts" | "vector">(),
            };
            entry.matchedBy.add("fts");
            hitMeta.set(chunkId, entry);
          });
        }

        const vectorScores = new Map<string, number>();
        let mode: "hybrid" | "fts-only" = "fts-only";

        if (this.#embedder) {
          const embedded = await Effect.runPromise(Effect.result(this.#embedder.embedTexts([input.query])));
          if (Result.isSuccess(embedded) && embedded.success[0] !== undefined) {
            const queryVec = embedded.success[0];
            const candidateRows = databaseRows(
              this.#connection
                .prepare(
                  `SELECT c.chunk_id, c.doc_id, d.source_id, d.rel_path, c.text, c.embedding_blob
                   FROM rag_chunks c
                   JOIN rag_documents d ON d.doc_id = c.doc_id
                   JOIN rag_sources s ON s.source_id = d.source_id
                   WHERE s.enabled = 1
                     AND c.embedding_blob IS NOT NULL
                     AND (s.scope = 'server' OR (s.scope = 'agent' AND s.owner_id = ?))`,
                )
                .all(input.agentId),
            );
            const ranked: { chunkId: string; sim: number; row: DynamicRecord }[] = [];
            for (const row of candidateRows) {
              const vec = decodeEmbedding(row.embedding_blob);
              if (!vec) continue;
              const sim = cosineSimilarity(queryVec, vec);
              if (sim > 0) {
                ranked.push({ chunkId: requiredStringColumn(row, "chunk_id"), sim, row });
              }
            }
            ranked.sort((a, b) => b.sim - a.sim);
            if (candidateRows.length > 0) mode = "hybrid";
            ranked.slice(0, candidateLimit).forEach((item, index) => {
              vectorScores.set(item.chunkId, 1 / (RRF_K + index + 1));
              const entry = hitMeta.get(item.chunkId) ?? {
                chunkId: item.chunkId,
                docId: requiredStringColumn(item.row, "doc_id"),
                sourceId: requiredStringColumn(item.row, "source_id"),
                relPath: requiredStringColumn(item.row, "rel_path"),
                text: requiredStringColumn(item.row, "text"),
                matchedBy: new Set<"fts" | "vector">(),
              };
              entry.matchedBy.add("vector");
              hitMeta.set(item.chunkId, entry);
            });
          }
        }

        const hits: KnowledgeHit[] = [...hitMeta.values()]
          .map((entry) => ({
            chunkId: entry.chunkId,
            docId: entry.docId,
            sourceId: entry.sourceId,
            relPath: entry.relPath,
            text: redactSecrets(entry.text).slice(0, LOCAL_RAG_LIMITS.maxSnippetLength),
            score: (ftsScores.get(entry.chunkId) ?? 0) + (vectorScores.get(entry.chunkId) ?? 0),
            matchedBy: [...entry.matchedBy],
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);

        return { mode, hits };
      },
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    });
  }
}
