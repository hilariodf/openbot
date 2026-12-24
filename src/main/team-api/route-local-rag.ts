import {
  parseDeleteRagSourceInput,
  parseIndexRagSourceInput,
  parseKnowledgeSearchInput,
  parseUpsertRagSourceInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { LOCAL_RAG_CAPABILITY, LOCAL_RAG_ROUTES } from "@openbot/contracts/team-protocol/local-rag-v1";
import { Effect } from "effect";
import type { LocalKnowledgeIndex } from "../../backend/local-knowledge-index";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

function parseBody<T>(parse: (value: unknown) => T, body: DynamicRecord): T {
  try {
    return parse(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid local RAG input.");
  }
}

export async function routeLocalRag(
  context: TeamApiRequestContext,
  localRag: LocalKnowledgeIndex | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(LOCAL_RAG_ROUTES).some((path) => path === url.pathname)) {
    return "unmatched";
  }
  if (!localRag || !capabilities.has(LOCAL_RAG_CAPABILITY)) {
    throw new HttpError(400, "This host does not support local hybrid RAG search.");
  }
  const body = await readJson(request);

  if (url.pathname === LOCAL_RAG_ROUTES.search) {
    const input = parseBody(parseKnowledgeSearchInput, body);
    const result = await Effect.runPromise(localRag.searchKnowledge(input));
    return json(200, result);
  }

  requireAdmin(member);
  switch (url.pathname) {
    case LOCAL_RAG_ROUTES.listSources:
      return json(200, localRag.listSources());
    case LOCAL_RAG_ROUTES.upsertSource: {
      const input = parseBody(parseUpsertRagSourceInput, body);
      return json(200, localRag.upsertSource(input));
    }
    case LOCAL_RAG_ROUTES.deleteSource: {
      const input = parseBody(parseDeleteRagSourceInput, body);
      return json(200, { deleted: localRag.deleteSource(input.sourceId) });
    }
    case LOCAL_RAG_ROUTES.indexSource: {
      const input = parseBody(parseIndexRagSourceInput, body);
      const result = await Effect.runPromise(localRag.indexSource(input.sourceId));
      return json(200, result);
    }
    default:
      return "unmatched";
  }
}
