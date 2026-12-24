// @vitest-environment node

import type { FederatedEnvelope } from "@openbot/contracts/team-protocol/host-federation-v1";
import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { CrossServerFederation, signFederatedEnvelope } from "./cross-server-federation";

async function generateSigningKeyPair(): Promise<{ privateKey: CryptoKey; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
}

function baseUnsigned(
  overrides: Partial<Omit<FederatedEnvelope, "signature">> = {},
): Omit<FederatedEnvelope, "signature"> {
  return {
    messageId: "msg-1",
    originHostId: "host-a",
    targetHostId: "host-b",
    channelId: "chan-shared",
    senderAgentId: "agent-a",
    targetAgentId: "agent-b",
    hopCount: 0,
    maxHops: 6,
    timestamp: "2026-12-24T11:00:00.000Z",
    nonce: "nonce-1",
    payload: {
      kind: "message",
      text: "Hello from host A",
    },
    ...overrides,
  };
}

describe("CrossServerFederation (M7B)", () => {
  it("stops cross-server ping-pong when hopCount reaches maxHops", async () => {
    const keyA = await generateSigningKeyPair();
    const nowRef = { ms: Date.parse("2026-12-24T11:00:00.000Z") };
    const federation = new CrossServerFederation({
      localHostId: "host-b",
      now: () => new Date(nowRef.ms),
      pinnedPeerKeys: new Map([["host-a", keyA.publicKey]]),
      evaluateActionPolicy: () => ({ decision: "allow" }),
    });

    const atLimit = await Effect.runPromise(
      signFederatedEnvelope(baseUnsigned({ hopCount: 6, maxHops: 6 }), keyA.privateKey),
    );
    const result = await Effect.runPromise(Effect.result(federation.verifyAndDeliverEnvelope(atLimit)));
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure.code).toBe("max_hops_exceeded");
    }
  });

  it("rejects replayed nonce, duplicate messageId, expired timestamp skew > 120s, and invalid signature", async () => {
    const keyA = await generateSigningKeyPair();
    const rogue = await generateSigningKeyPair();
    const nowRef = { ms: Date.parse("2026-12-24T11:00:00.000Z") };
    const federation = new CrossServerFederation({
      localHostId: "host-b",
      now: () => new Date(nowRef.ms),
      pinnedPeerKeys: new Map([["host-a", keyA.publicKey]]),
      evaluateActionPolicy: () => ({ decision: "allow" }),
    });

    // Valid first delivery
    const valid = await Effect.runPromise(signFederatedEnvelope(baseUnsigned(), keyA.privateKey));
    const delivered = await Effect.runPromise(federation.verifyAndDeliverEnvelope(valid));
    expect(delivered.status).toBe("delivered");

    // Replayed nonce
    const replayedNonce = await Effect.runPromise(
      signFederatedEnvelope(baseUnsigned({ messageId: "msg-2", nonce: "nonce-1" }), keyA.privateKey),
    );
    const replayErr = await Effect.runPromise(Effect.result(federation.verifyAndDeliverEnvelope(replayedNonce)));
    expect(Result.isFailure(replayErr)).toBe(true);
    if (Result.isFailure(replayErr)) expect(replayErr.failure.code).toBe("replayed_nonce");

    // Duplicate messageId
    const dupMsg = await Effect.runPromise(
      signFederatedEnvelope(baseUnsigned({ messageId: "msg-1", nonce: "nonce-2" }), keyA.privateKey),
    );
    const dupErr = await Effect.runPromise(Effect.result(federation.verifyAndDeliverEnvelope(dupMsg)));
    expect(Result.isFailure(dupErr)).toBe(true);
    if (Result.isFailure(dupErr)) expect(dupErr.failure.code).toBe("duplicate_message");

    // Timestamp skew > 120s
    const stale = await Effect.runPromise(
      signFederatedEnvelope(
        baseUnsigned({ messageId: "msg-3", nonce: "nonce-3", timestamp: "2026-12-24T10:57:00.000Z" }),
        keyA.privateKey,
      ),
    );
    const skewErr = await Effect.runPromise(Effect.result(federation.verifyAndDeliverEnvelope(stale)));
    expect(Result.isFailure(skewErr)).toBe(true);
    if (Result.isFailure(skewErr)) expect(skewErr.failure.code).toBe("timestamp_skew");

    // Bad signature (signed by rogue key)
    const forged = await Effect.runPromise(
      signFederatedEnvelope(baseUnsigned({ messageId: "msg-4", nonce: "nonce-4" }), rogue.privateKey),
    );
    const authErr = await Effect.runPromise(Effect.result(federation.verifyAndDeliverEnvelope(forged)));
    expect(Result.isFailure(authErr)).toBe(true);
    if (Result.isFailure(authErr)) expect(authErr.failure.code).toBe("federation_auth_failed");
  });

  it("queues outbound envelope persistently when target peer is offline and drains on reconnect", async () => {
    const keyA = await generateSigningKeyPair();
    const federation = new CrossServerFederation({
      localHostId: "host-a",
      now: () => new Date("2026-12-24T11:00:00.000Z"),
      pinnedPeerKeys: new Map(),
      evaluateActionPolicy: () => ({ decision: "allow" }),
    });

    const env = await Effect.runPromise(signFederatedEnvelope(baseUnsigned(), keyA.privateKey));
    const queued = federation.enqueueOutbound(env);
    expect(queued.status).toBe("peer_offline");
    expect(federation.pendingOutbound("host-b")).toHaveLength(1);

    const sentIds: string[] = [];
    const drained = await Effect.runPromise(
      federation.drainOutbound("host-b", async (item) => {
        sentIds.push(item.messageId);
        return true;
      }),
    );
    expect(drained).toBe(1);
    expect(sentIds).toEqual(["msg-1"]);
    expect(federation.pendingOutbound("host-b")).toHaveLength(0);
  });

  it("evaluates local action-policy-v1 on target host before accepting remote task or computer-use", async () => {
    const keyA = await generateSigningKeyPair();
    const federation = new CrossServerFederation({
      localHostId: "host-b",
      now: () => new Date("2026-12-24T11:00:00.000Z"),
      pinnedPeerKeys: new Map([["host-a", keyA.publicKey]]),
      evaluateActionPolicy: (envelope) => {
        if (envelope.payload.kind === "computer_use") {
          return { decision: "deny", reason: "Remote computer use is disabled by local policy" };
        }
        return { decision: "allow" };
      },
    });

    const cuEnvelope = await Effect.runPromise(
      signFederatedEnvelope(
        baseUnsigned({
          messageId: "msg-cu",
          nonce: "nonce-cu",
          payload: { kind: "computer_use", text: "Click system settings" },
        }),
        keyA.privateKey,
      ),
    );
    const denied = await Effect.runPromise(Effect.result(federation.verifyAndDeliverEnvelope(cuEnvelope)));
    expect(Result.isFailure(denied)).toBe(true);
    if (Result.isFailure(denied)) {
      expect(denied.failure.code).toBe("policy_denied");
    }
  });
});
