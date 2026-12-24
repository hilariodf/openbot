import { isDynamicRecord, isOneOf, isString } from "@openbot/contracts/runtime-values";
import {
  FEDERATED_PAYLOAD_KINDS,
  type FederatedEnvelope,
  type FederatedPayloadKind,
  HOST_FEDERATION_CAPABILITY,
  HOST_FEDERATION_ROUTES,
} from "@openbot/contracts/team-protocol/host-federation-v1";
import { Effect } from "effect";
import { type CrossServerFederation, FederationError } from "../cross-server-federation";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";

function parseEnvelope(body: unknown): FederatedEnvelope {
  if (!isDynamicRecord(body) || !isDynamicRecord(body.payload)) {
    throw new HttpError(400, "Invalid federated envelope.");
  }
  const kind = body.payload.kind;
  if (!isOneOf(FEDERATED_PAYLOAD_KINDS, kind)) {
    throw new HttpError(400, "Invalid federated payload kind.");
  }
  const typedKind: FederatedPayloadKind = kind;
  if (
    !isString(body.messageId) ||
    !isString(body.originHostId) ||
    !isString(body.targetHostId) ||
    !isString(body.channelId) ||
    !isString(body.senderAgentId) ||
    typeof body.hopCount !== "number" ||
    typeof body.maxHops !== "number" ||
    !isString(body.timestamp) ||
    !isString(body.nonce) ||
    !isString(body.payload.text) ||
    !isString(body.signature)
  ) {
    throw new HttpError(400, "Invalid federated envelope fields.");
  }
  return {
    messageId: body.messageId,
    originHostId: body.originHostId,
    targetHostId: body.targetHostId,
    channelId: body.channelId,
    senderAgentId: body.senderAgentId,
    ...(isString(body.targetAgentId) ? { targetAgentId: body.targetAgentId } : {}),
    hopCount: body.hopCount,
    maxHops: body.maxHops,
    timestamp: body.timestamp,
    nonce: body.nonce,
    payload: { kind: typedKind, text: body.payload.text },
    signature: body.signature,
  };
}

export async function routeFederation(
  context: TeamApiRequestContext,
  federation: CrossServerFederation | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || !Object.values(HOST_FEDERATION_ROUTES).some((path) => path === url.pathname)) {
    return "unmatched";
  }
  if (!federation || !capabilities.has(HOST_FEDERATION_CAPABILITY)) {
    throw new HttpError(400, "This host does not support cross-server federation.");
  }

  if (url.pathname === HOST_FEDERATION_ROUTES.status) {
    return json(200, {
      hostId: federation.localHostId(),
      online: true,
      queuedOutbound: federation.totalPendingOutbound(),
    });
  }

  const body = await readJson(request);
  const envelope = parseEnvelope(body);
  try {
    const outcome = await Effect.runPromise(federation.verifyAndDeliverEnvelope(envelope));
    return json(200, outcome);
  } catch (error) {
    if (error instanceof FederationError) {
      const status =
        error.code === "federation_auth_failed" || error.code === "policy_denied"
          ? 403
          : error.code === "duplicate_message" || error.code === "replayed_nonce"
            ? 409
            : 400;
      throw new HttpError(status, error.message);
    }
    throw new HttpError(500, error instanceof Error ? error.message : "Federation delivery failed.");
  }
}
