import { isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const RAG_SCOPES = ["server", "agent"] as const;
export type RagScope = (typeof RAG_SCOPES)[number];

export const RAG_SEARCH_MODES = ["hybrid", "fts-only"] as const;
export type RagSearchMode = (typeof RAG_SEARCH_MODES)[number];

export const LOCAL_RAG_LIMITS = {
  maxIdLength: 128,
  maxPathLength: 1024,
  maxQueryLength: 2_000,
  maxSnippetLength: 4_000,
  maxSources: 200,
  maxHits: 50,
} as const;

export interface RagSource {
  readonly sourceId: string;
  readonly scope: RagScope;
  readonly ownerId: string | null;
  readonly rootPath: string;
  readonly enabled: boolean;
  readonly lastIndexedAt: string | null;
}

export interface UpsertRagSourceInput {
  readonly sourceId?: string;
  readonly scope: RagScope;
  readonly ownerId: string | null;
  readonly rootPath: string;
  readonly enabled: boolean;
}

export interface DeleteRagSourceInput {
  readonly sourceId: string;
}

export interface IndexRagSourceInput {
  readonly sourceId: string;
}

export interface IndexRagSourceResult {
  readonly sourceId: string;
  readonly added: number;
  readonly updated: number;
  readonly removed: number;
  readonly embeddingMode: RagSearchMode;
}

export interface KnowledgeSearchInput {
  readonly agentId: string;
  readonly query: string;
  readonly limit?: number;
}

export interface KnowledgeHit {
  readonly chunkId: string;
  readonly docId: string;
  readonly sourceId: string;
  readonly relPath: string;
  readonly text: string;
  readonly score: number;
  readonly matchedBy: readonly ("fts" | "vector")[];
}

export interface KnowledgeSearchResult {
  readonly mode: RagSearchMode;
  readonly hits: readonly KnowledgeHit[];
}

function parseBoundedText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.trim().length === 0 || value.length > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.trim();
}

function parseOptionalBoundedText(value: unknown, max: number, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (!isString(value)) throw new Error(`Invalid ${label}.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > max) throw new Error(`Invalid ${label}.`);
  return trimmed;
}

function parseNonNegativeInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function parseScore(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

export function isRagScope(value: unknown): value is RagScope {
  return isOneOf(RAG_SCOPES, value);
}

export function isRagSearchMode(value: unknown): value is RagSearchMode {
  return isOneOf(RAG_SEARCH_MODES, value);
}

export function parseUpsertRagSourceInput(value: unknown): UpsertRagSourceInput {
  if (!isDynamicRecord(value) || !isRagScope(value.scope) || !isBoolean(value.enabled)) {
    throw new Error("Invalid RAG source input.");
  }
  const sourceId =
    value.sourceId === undefined
      ? undefined
      : parseBoundedText(value.sourceId, LOCAL_RAG_LIMITS.maxIdLength, "sourceId");
  const ownerId = parseOptionalBoundedText(value.ownerId, LOCAL_RAG_LIMITS.maxIdLength, "ownerId");
  if (value.scope === "agent" && ownerId === null) {
    throw new Error("ownerId is required for agent RAG scope.");
  }
  return {
    ...(sourceId === undefined ? {} : { sourceId }),
    scope: value.scope,
    ownerId: value.scope === "server" ? null : ownerId,
    rootPath: parseBoundedText(value.rootPath, LOCAL_RAG_LIMITS.maxPathLength, "rootPath"),
    enabled: value.enabled,
  };
}

export function parseDeleteRagSourceInput(value: unknown): DeleteRagSourceInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid delete RAG source input.");
  return { sourceId: parseBoundedText(value.sourceId, LOCAL_RAG_LIMITS.maxIdLength, "sourceId") };
}

export function parseIndexRagSourceInput(value: unknown): IndexRagSourceInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid index RAG source input.");
  return { sourceId: parseBoundedText(value.sourceId, LOCAL_RAG_LIMITS.maxIdLength, "sourceId") };
}

export function parseKnowledgeSearchInput(value: unknown): KnowledgeSearchInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid knowledge search input.");
  let limit: number | undefined;
  if (value.limit !== undefined) {
    const parsed = parseNonNegativeInt(value.limit, "limit");
    if (parsed < 1 || parsed > LOCAL_RAG_LIMITS.maxHits) throw new Error("Invalid limit.");
    limit = parsed;
  }
  return {
    agentId: parseBoundedText(value.agentId, LOCAL_RAG_LIMITS.maxIdLength, "agentId"),
    query: parseBoundedText(value.query, LOCAL_RAG_LIMITS.maxQueryLength, "query"),
    ...(limit === undefined ? {} : { limit }),
  };
}

export function decodeRagSource(value: unknown): RagSource {
  if (!isDynamicRecord(value) || !isRagScope(value.scope) || !isBoolean(value.enabled)) {
    throw new Error("Invalid RAG source.");
  }
  return {
    sourceId: parseBoundedText(value.sourceId, LOCAL_RAG_LIMITS.maxIdLength, "sourceId"),
    scope: value.scope,
    ownerId: parseOptionalBoundedText(value.ownerId, LOCAL_RAG_LIMITS.maxIdLength, "ownerId"),
    rootPath: parseBoundedText(value.rootPath, LOCAL_RAG_LIMITS.maxPathLength, "rootPath"),
    enabled: value.enabled,
    lastIndexedAt: parseOptionalBoundedText(value.lastIndexedAt, 64, "lastIndexedAt"),
  };
}

export function decodeRagSources(value: unknown): RagSource[] {
  if (!Array.isArray(value)) throw new Error("Invalid RAG source list.");
  return value.map(decodeRagSource);
}

export function decodeIndexRagSourceResult(value: unknown): IndexRagSourceResult {
  if (!isDynamicRecord(value) || !isRagSearchMode(value.embeddingMode)) {
    throw new Error("Invalid index RAG source result.");
  }
  return {
    sourceId: parseBoundedText(value.sourceId, LOCAL_RAG_LIMITS.maxIdLength, "sourceId"),
    added: parseNonNegativeInt(value.added, "added"),
    updated: parseNonNegativeInt(value.updated, "updated"),
    removed: parseNonNegativeInt(value.removed, "removed"),
    embeddingMode: value.embeddingMode,
  };
}

export function decodeKnowledgeHit(value: unknown): KnowledgeHit {
  if (!isDynamicRecord(value) || !Array.isArray(value.matchedBy)) {
    throw new Error("Invalid knowledge hit.");
  }
  const matchedBy: ("fts" | "vector")[] = [];
  for (const item of value.matchedBy) {
    if (item === "fts" || item === "vector") matchedBy.push(item);
  }
  return {
    chunkId: parseBoundedText(value.chunkId, LOCAL_RAG_LIMITS.maxIdLength, "chunkId"),
    docId: parseBoundedText(value.docId, LOCAL_RAG_LIMITS.maxIdLength, "docId"),
    sourceId: parseBoundedText(value.sourceId, LOCAL_RAG_LIMITS.maxIdLength, "sourceId"),
    relPath: parseBoundedText(value.relPath, LOCAL_RAG_LIMITS.maxPathLength, "relPath"),
    text: parseBoundedText(value.text, LOCAL_RAG_LIMITS.maxSnippetLength, "text"),
    score: parseScore(value.score, "score"),
    matchedBy,
  };
}

export function decodeKnowledgeSearchResult(value: unknown): KnowledgeSearchResult {
  if (!isDynamicRecord(value) || !isRagSearchMode(value.mode) || !Array.isArray(value.hits)) {
    throw new Error("Invalid knowledge search result.");
  }
  return {
    mode: value.mode,
    hits: value.hits.map(decodeKnowledgeHit),
  };
}
