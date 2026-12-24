import {
  adminRoute,
  boolean,
  count,
  empty,
  fields,
  identifier,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const HOST_FEDERATION_CAPABILITY = "host-federation-v1";
export const HOST_FEDERATION_ROUTES = {
  deliver: "/v1/federation/deliver",
  status: "/v1/federation/status",
} as const;

export const FEDERATED_PAYLOAD_KINDS = ["message", "task", "computer_use"] as const;
export type FederatedPayloadKind = (typeof FEDERATED_PAYLOAD_KINDS)[number];

export interface FederatedPayload {
  readonly kind: FederatedPayloadKind;
  readonly text: string;
}

export interface FederatedEnvelope {
  readonly messageId: string;
  readonly originHostId: string;
  readonly targetHostId: string;
  readonly channelId: string;
  readonly senderAgentId: string;
  readonly targetAgentId?: string | undefined;
  readonly hopCount: number;
  readonly maxHops: number;
  readonly timestamp: string;
  readonly nonce: string;
  readonly payload: FederatedPayload;
  readonly signature: string;
}

export const HOST_FEDERATION_LIMITS = {
  defaultMaxHops: 6,
  maxClockSkewMs: 120_000,
  maxTextLength: 32_000,
  maxSeenEntries: 5_000,
} as const;

const payloadWire = fields({
  kind: oneOf(...FEDERATED_PAYLOAD_KINDS),
  text: string(HOST_FEDERATION_LIMITS.maxTextLength),
});

const envelopeWire = fields(
  {
    messageId: identifier,
    originHostId: identifier,
    targetHostId: identifier,
    channelId: identifier,
    senderAgentId: identifier,
    hopCount: count,
    maxHops: count,
    timestamp: string(64),
    nonce: string(128),
    payload: payloadWire,
    signature: string(512),
  },
  {
    targetAgentId: identifier,
  },
);

export const HOST_FEDERATION_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    HOST_FEDERATION_ROUTES.deliver,
    adminRoute(
      envelopeWire,
      fields({
        status: oneOf("delivered", "peer_offline"),
        messageId: identifier,
      }),
    ),
  ],
  [
    HOST_FEDERATION_ROUTES.status,
    adminRoute(
      empty,
      fields({
        hostId: identifier,
        online: boolean,
        queuedOutbound: count,
      }),
    ),
  ],
]);
