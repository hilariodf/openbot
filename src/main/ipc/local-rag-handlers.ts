import {
  decodeIndexRagSourceResult,
  decodeKnowledgeSearchResult,
  decodeRagSource,
  decodeRagSources,
  parseDeleteRagSourceInput,
  parseIndexRagSourceInput,
  parseKnowledgeSearchInput,
  parseUpsertRagSourceInput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { LOCAL_RAG_CAPABILITY, LOCAL_RAG_ROUTES } from "@openbot/contracts/team-protocol/local-rag-v1";
import { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { LocalKnowledgeIndex } from "../../backend/local-knowledge-index";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

interface LocalRagRemoteServers {
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

export interface LocalRagIpcDependencies {
  localRag: LocalKnowledgeIndex;
  remoteServers: LocalRagRemoteServers;
}

function decodeDeleted(value: unknown): { deleted: boolean } {
  if (!isDynamicRecord(value) || typeof value.deleted !== "boolean") {
    throw new Error("Invalid delete RAG source response.");
  }
  return { deleted: value.deleted };
}

export function localRagIpcHandlers({
  localRag,
  remoteServers,
}: LocalRagIpcDependencies): Pick<IpcGroupHandlers, "localRag"> {
  function remote<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    if (!remoteServers.supportsCapability(serverId, LOCAL_RAG_CAPABILITY)) {
      throw new Error("This server does not support local hybrid RAG search.");
    }
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  return {
    localRag: {
      listSources: scopedQueryHandler({
        local: () => localRag.listSources(),
        remote: (serverId) => remote(serverId, LOCAL_RAG_ROUTES.listSources, decodeRagSources, {}),
      }),
      upsertSource: scopedHandler(parseUpsertRagSourceInput, {
        local: (input) => localRag.upsertSource(input),
        remote: (input, serverId) => remote(serverId, LOCAL_RAG_ROUTES.upsertSource, decodeRagSource, input),
      }),
      deleteSource: scopedHandler(parseDeleteRagSourceInput, {
        local: ({ sourceId }) => ({ deleted: localRag.deleteSource(sourceId) }),
        remote: (input, serverId) => remote(serverId, LOCAL_RAG_ROUTES.deleteSource, decodeDeleted, input),
      }),
      indexSource: scopedHandler(parseIndexRagSourceInput, {
        local: ({ sourceId }) => Effect.runPromise(localRag.indexSource(sourceId)),
        remote: (input, serverId) => remote(serverId, LOCAL_RAG_ROUTES.indexSource, decodeIndexRagSourceResult, input),
      }),
      search: scopedHandler(parseKnowledgeSearchInput, {
        local: (input) => Effect.runPromise(localRag.searchKnowledge(input)),
        remote: (input, serverId) => remote(serverId, LOCAL_RAG_ROUTES.search, decodeKnowledgeSearchResult, input),
      }),
    },
  };
}
