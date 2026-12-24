import { LOCAL_RAG_LIMITS, RAG_SCOPES, RAG_SEARCH_MODES } from "../ipc-local-rag";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const LOCAL_RAG_CAPABILITY = "local-rag-v1";
export const LOCAL_RAG_ROUTES = {
  listSources: "/v1/local-rag/sources/list",
  upsertSource: "/v1/local-rag/sources",
  deleteSource: "/v1/local-rag/sources/delete",
  indexSource: "/v1/local-rag/sources/index",
  search: "/v1/local-rag/search",
} as const;

const scoreDecoder: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid score.");
  return value;
};

const ragSourceWire = fields({
  sourceId: identifier,
  scope: oneOf(...RAG_SCOPES),
  ownerId: nullable(identifier),
  rootPath: string(LOCAL_RAG_LIMITS.maxPathLength),
  enabled: boolean,
  lastIndexedAt: nullable(string(64)),
});

const indexResultWire = fields({
  sourceId: identifier,
  added: count,
  updated: count,
  removed: count,
  embeddingMode: oneOf(...RAG_SEARCH_MODES),
});

const knowledgeHitWire = fields({
  chunkId: identifier,
  docId: identifier,
  sourceId: identifier,
  relPath: string(LOCAL_RAG_LIMITS.maxPathLength),
  text: string(LOCAL_RAG_LIMITS.maxSnippetLength),
  score: scoreDecoder,
  matchedBy: list(oneOf("fts", "vector"), 2),
});

const searchResultWire = fields({
  mode: oneOf(...RAG_SEARCH_MODES),
  hits: list(knowledgeHitWire, LOCAL_RAG_LIMITS.maxHits),
});

export const LOCAL_RAG_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [LOCAL_RAG_ROUTES.listSources, adminRoute(empty, list(ragSourceWire, LOCAL_RAG_LIMITS.maxSources))],
  [
    LOCAL_RAG_ROUTES.upsertSource,
    adminRoute(
      fields(
        {
          scope: oneOf(...RAG_SCOPES),
          ownerId: nullable(identifier),
          rootPath: string(LOCAL_RAG_LIMITS.maxPathLength),
          enabled: boolean,
        },
        { sourceId: identifier },
      ),
      ragSourceWire,
    ),
  ],
  [LOCAL_RAG_ROUTES.deleteSource, adminRoute(fields({ sourceId: identifier }), fields({ deleted: boolean }))],
  [LOCAL_RAG_ROUTES.indexSource, adminRoute(fields({ sourceId: identifier }), indexResultWire)],
  [
    LOCAL_RAG_ROUTES.search,
    adminRoute(
      fields(
        {
          agentId: identifier,
          query: string(LOCAL_RAG_LIMITS.maxQueryLength),
        },
        { limit: count },
      ),
      searchResultWire,
    ),
  ],
]);
