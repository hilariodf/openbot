import { type FederatedEnvelope, HOST_FEDERATION_LIMITS } from "@openbot/contracts/team-protocol/host-federation-v1";
import { Effect, Schema } from "effect";

export class FederationError extends Schema.TaggedError<FederationError>()("FederationError", {
  code: Schema.Literals([
    "max_hops_exceeded",
    "duplicate_message",
    "replayed_nonce",
    "timestamp_skew",
    "federation_auth_failed",
    "policy_denied",
    "invalid_envelope",
  ]),
  message: Schema.String,
}) {}

export interface FederationPolicyOutcome {
  readonly decision: "allow" | "deny";
  readonly reason?: string;
}

export interface DeliveryOutcome {
  readonly status: "delivered" | "peer_offline";
  readonly messageId: string;
}

export interface CrossServerFederationOptions {
  readonly localHostId: string;
  readonly pinnedPeerKeys: ReadonlyMap<string, CryptoKey>;
  readonly evaluateActionPolicy: (envelope: FederatedEnvelope) => FederationPolicyOutcome;
  readonly onDeliver?: (envelope: FederatedEnvelope) => Promise<void>;
  readonly now?: () => Date;
}

function canonicalPayloadBytes(unsigned: Omit<FederatedEnvelope, "signature">): Uint8Array<ArrayBuffer> {
  const canonical = JSON.stringify({
    messageId: unsigned.messageId,
    originHostId: unsigned.originHostId,
    targetHostId: unsigned.targetHostId,
    channelId: unsigned.channelId,
    senderAgentId: unsigned.senderAgentId,
    targetAgentId: unsigned.targetAgentId ?? null,
    hopCount: unsigned.hopCount,
    maxHops: unsigned.maxHops,
    timestamp: unsigned.timestamp,
    nonce: unsigned.nonce,
    payload: {
      kind: unsigned.payload.kind,
      text: unsigned.payload.text,
    },
  });
  const encoded = new TextEncoder().encode(canonical);
  const buffer = new ArrayBuffer(encoded.byteLength);
  const view = new Uint8Array(buffer);
  view.set(encoded);
  return view;
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const raw = Buffer.from(input, "base64url");
  const buffer = new ArrayBuffer(raw.byteLength);
  const view = new Uint8Array(buffer);
  view.set(raw);
  return view;
}

export const signFederatedEnvelope = Effect.fn("Federation.signEnvelope")(function* (
  unsigned: Omit<FederatedEnvelope, "signature">,
  privateKey: CryptoKey,
): Effect.fn.Return<FederatedEnvelope, FederationError> {
  const signatureBytes = yield* Effect.tryPromise({
    try: () => crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, canonicalPayloadBytes(unsigned)),
    catch: (error) =>
      new FederationError({
        code: "federation_auth_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
  });
  return {
    ...unsigned,
    signature: Buffer.from(signatureBytes).toString("base64url"),
  };
});

export class CrossServerFederation {
  readonly #localHostId: string;
  readonly #pinnedPeerKeys: ReadonlyMap<string, CryptoKey>;
  readonly #evaluateActionPolicy: (envelope: FederatedEnvelope) => FederationPolicyOutcome;
  readonly #onDeliver: ((envelope: FederatedEnvelope) => Promise<void>) | undefined;
  readonly #now: () => Date;
  readonly #seenMessageIds = new Set<string>();
  readonly #seenNonces = new Set<string>();
  readonly #outboundQueues = new Map<string, FederatedEnvelope[]>();

  constructor(options: CrossServerFederationOptions) {
    this.#localHostId = options.localHostId;
    this.#pinnedPeerKeys = options.pinnedPeerKeys;
    this.#evaluateActionPolicy = options.evaluateActionPolicy;
    this.#onDeliver = options.onDeliver;
    this.#now = options.now ?? (() => new Date());
  }

  localHostId(): string {
    return this.#localHostId;
  }

  #rememberBounded(set: Set<string>, value: string): void {
    set.add(value);
    while (set.size > HOST_FEDERATION_LIMITS.maxSeenEntries) {
      const oldest = set.values().next().value;
      if (oldest === undefined) break;
      set.delete(oldest);
    }
  }

  readonly verifyAndDeliverEnvelope = Effect.fn("Federation.verifyAndDeliverEnvelope")(function* (
    this: CrossServerFederation,
    envelope: FederatedEnvelope,
  ): Effect.fn.Return<DeliveryOutcome, FederationError> {
    if (envelope.maxHops <= 0 || envelope.hopCount < 0 || envelope.hopCount >= envelope.maxHops) {
      return yield* new FederationError({
        code: "max_hops_exceeded",
        message: `Envelope hopCount (${envelope.hopCount}) reached maxHops (${envelope.maxHops}).`,
      });
    }

    const timestampMs = Date.parse(envelope.timestamp);
    if (!Number.isFinite(timestampMs)) {
      return yield* new FederationError({
        code: "invalid_envelope",
        message: "Envelope timestamp is not a valid ISO-8601 string.",
      });
    }
    const skewMs = Math.abs(this.#now().getTime() - timestampMs);
    if (skewMs > HOST_FEDERATION_LIMITS.maxClockSkewMs) {
      return yield* new FederationError({
        code: "timestamp_skew",
        message: `Envelope timestamp skew (${skewMs}ms) exceeds ${HOST_FEDERATION_LIMITS.maxClockSkewMs}ms limit.`,
      });
    }

    if (this.#seenMessageIds.has(envelope.messageId)) {
      return yield* new FederationError({
        code: "duplicate_message",
        message: `Duplicate federated messageId: ${envelope.messageId}`,
      });
    }

    if (this.#seenNonces.has(envelope.nonce)) {
      return yield* new FederationError({
        code: "replayed_nonce",
        message: `Replayed federated nonce: ${envelope.nonce}`,
      });
    }

    const peerKey = this.#pinnedPeerKeys.get(envelope.originHostId);
    if (!peerKey) {
      return yield* new FederationError({
        code: "federation_auth_failed",
        message: `Unknown or unpinned origin host: ${envelope.originHostId}`,
      });
    }

    const { signature, ...unsigned } = envelope;
    const validSignature = yield* Effect.tryPromise({
      try: () =>
        crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          peerKey,
          fromBase64Url(signature),
          canonicalPayloadBytes(unsigned),
        ),
      catch: () =>
        new FederationError({
          code: "federation_auth_failed",
          message: "Failed to verify P-256 envelope signature.",
        }),
    });
    if (!validSignature) {
      return yield* new FederationError({
        code: "federation_auth_failed",
        message: "Envelope P-256 signature verification failed.",
      });
    }

    const policy = this.#evaluateActionPolicy(envelope);
    if (policy.decision !== "allow") {
      return yield* new FederationError({
        code: "policy_denied",
        message: policy.reason ?? "Local host action policy denied federated envelope.",
      });
    }

    this.#rememberBounded(this.#seenMessageIds, envelope.messageId);
    this.#rememberBounded(this.#seenNonces, envelope.nonce);

    if (this.#onDeliver) {
      yield* Effect.tryPromise({
        try: () => this.#onDeliver?.(envelope) ?? Promise.resolve(),
        catch: (error) =>
          new FederationError({
            code: "invalid_envelope",
            message: error instanceof Error ? error.message : String(error),
          }),
      });
    }

    return { status: "delivered", messageId: envelope.messageId };
  });

  enqueueOutbound(envelope: FederatedEnvelope): DeliveryOutcome {
    const queue = this.#outboundQueues.get(envelope.targetHostId) ?? [];
    queue.push(envelope);
    this.#outboundQueues.set(envelope.targetHostId, queue);
    return { status: "peer_offline", messageId: envelope.messageId };
  }

  pendingOutbound(targetHostId: string): readonly FederatedEnvelope[] {
    return this.#outboundQueues.get(targetHostId) ?? [];
  }

  totalPendingOutbound(): number {
    let total = 0;
    for (const queue of this.#outboundQueues.values()) total += queue.length;
    return total;
  }

  readonly drainOutbound = Effect.fn("Federation.drainOutbound")(function* (
    this: CrossServerFederation,
    targetHostId: string,
    deliver: (envelope: FederatedEnvelope) => Promise<boolean>,
  ): Effect.fn.Return<number> {
    const queue = this.#outboundQueues.get(targetHostId);
    if (!queue || queue.length === 0) return 0;
    const remaining: FederatedEnvelope[] = [];
    let deliveredCount = 0;
    for (const item of queue) {
      const ok = yield* Effect.tryPromise({
        try: () => deliver(item),
        catch: () => false,
      }).pipe(Effect.orElseSucceed(() => false));
      if (ok) {
        deliveredCount += 1;
      } else {
        remaining.push(item);
      }
    }
    if (remaining.length === 0) {
      this.#outboundQueues.delete(targetHostId);
    } else {
      this.#outboundQueues.set(targetHostId, remaining);
    }
    return deliveredCount;
  });
}
