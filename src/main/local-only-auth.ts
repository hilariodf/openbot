import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  type DirectPairingTicket,
  HOST_MESH_LIMITS,
  type LocalHostIdentity,
  type MeshPeerRecord,
} from "@openbot/contracts/ipc";
import { createOpenBotLogger, registerSecretValue } from "@openbot/logging";
import { Effect, Schema } from "effect";
import type { SecretCipher } from "./provider-credential-store";
import { RemoteWorkflowError } from "./remote-service-effects";
import { loadStoredP256Key, type StoredP256Key } from "./stored-p256-key";

const logger = createOpenBotLogger("local-only-auth");

export class PairingError extends Schema.TaggedError<PairingError>()("PairingError", {
  code: Schema.Literals(["ticket_invalid", "ticket_expired", "identity_unavailable"]),
  message: Schema.String,
}) {}

interface PendingTicket {
  readonly ticket: DirectPairingTicket;
  readonly expiresAtMs: number;
}

export interface LocalOnlyAuthOptions {
  readonly keyPath: string;
  readonly cipher: SecretCipher;
  readonly mode?: "local-only" | "account";
  readonly now?: () => Date;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export class LocalOnlyAuthService {
  readonly #keyPath: string;
  readonly #cipher: SecretCipher;
  readonly #mode: "local-only" | "account";
  readonly #now: () => Date;
  #storedKey: StoredP256Key | null = null;
  #identity: LocalHostIdentity | null = null;
  readonly #tickets = new Map<string, PendingTicket>();
  readonly #peers = new Map<string, MeshPeerRecord & { readonly sessionTokenHash: string }>();
  readonly #agentHosts = new Map<string, string>();

  constructor(options: LocalOnlyAuthOptions) {
    this.#keyPath = options.keyPath;
    this.#cipher = options.cipher;
    this.#mode = options.mode ?? "local-only";
    this.#now = options.now ?? (() => new Date());
  }

  readonly createLocalHostIdentity = Effect.fn("LocalOnlyAuth.createLocalHostIdentity")(function* (
    this: LocalOnlyAuthService,
  ): Effect.fn.Return<LocalHostIdentity, RemoteWorkflowError> {
    if (this.#identity) return this.#identity;
    const key = yield* loadStoredP256Key(this.#keyPath, this.#cipher, {
      cannotEncrypt: "Unable to encrypt local host P-256 key.",
      cannotSave: "Unable to persist local host P-256 key.",
      warn: (message) => logger.warn(message),
    });
    if (!key) {
      return yield* new RemoteWorkflowError({ cause: new Error("Failed to load or create local P-256 key.") });
    }
    this.#storedKey = key;
    const fullHash = sha256Hex(key.publicKey);
    this.#identity = {
      hostId: `host-${fullHash.slice(0, 16)}`,
      publicKey: key.publicKey,
      fingerprint: fullHash.slice(0, 32),
      mode: this.#mode,
    };
    return this.#identity;
  });

  storedPrivateKey(): CryptoKey | null {
    return this.#storedKey?.privateKey ?? null;
  }

  readonly createPairingTicket = Effect.fn("LocalOnlyAuth.createPairingTicket")(function* (
    this: LocalOnlyAuthService,
    endpointUrl: string,
  ): Effect.fn.Return<DirectPairingTicket, RemoteWorkflowError> {
    const identity = yield* this.createLocalHostIdentity();
    const nowMs = this.#now().getTime();
    const expiresAtMs = nowMs + HOST_MESH_LIMITS.pairingTicketTtlMs;
    const oneTimeToken = randomBytes(24).toString("base64url");
    registerSecretValue(oneTimeToken);
    const ticket: DirectPairingTicket = {
      hostId: identity.hostId,
      endpointUrl: endpointUrl.trim(),
      publicKey: identity.publicKey,
      oneTimeToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
    this.#tickets.set(oneTimeToken, { ticket, expiresAtMs });
    return ticket;
  });

  readonly redeemPairingTicket = Effect.fn("LocalOnlyAuth.redeemPairingTicket")(function* (
    this: LocalOnlyAuthService,
    input: { readonly ticketToken: string; readonly clientPublicKey: string; readonly label: string },
  ): Effect.fn.Return<{ peerId: string; sessionToken: string }, PairingError> {
    let matchedKey: string | null = null;
    for (const candidateKey of this.#tickets.keys()) {
      if (safeEqual(candidateKey, input.ticketToken)) {
        matchedKey = candidateKey;
        break;
      }
    }
    if (matchedKey === null) {
      return yield* new PairingError({
        code: "ticket_invalid",
        message: "Pairing ticket is invalid or has already been redeemed.",
      });
    }
    const entry = this.#tickets.get(matchedKey);
    // Always consume immediately (single-use enforcement).
    this.#tickets.delete(matchedKey);
    if (!entry || this.#now().getTime() > entry.expiresAtMs) {
      return yield* new PairingError({
        code: "ticket_expired",
        message: "Pairing ticket has expired. Generate a new pairing QR code.",
      });
    }

    const peerId = `peer-${randomUUID()}`;
    const sessionToken = randomBytes(32).toString("base64url");
    registerSecretValue(sessionToken);
    this.#peers.set(peerId, {
      peerId,
      label: input.label.trim(),
      publicKey: input.clientPublicKey.trim(),
      endpointUrl: entry.ticket.endpointUrl,
      online: true,
      latencyMs: null,
      pairedAt: this.#now().toISOString(),
      sessionTokenHash: sha256Hex(sessionToken),
    });
    return { peerId, sessionToken };
  });

  listPeers(): MeshPeerRecord[] {
    return [...this.#peers.values()].map(({ sessionTokenHash: _hash, ...peer }) => peer);
  }

  removePeer(peerId: string): boolean {
    return this.#peers.delete(peerId);
  }

  verifySessionToken(token: string): MeshPeerRecord | null {
    const hash = sha256Hex(token);
    for (const entry of this.#peers.values()) {
      if (safeEqual(entry.sessionTokenHash, hash)) {
        const { sessionTokenHash: _hash, ...peer } = entry;
        return peer;
      }
    }
    return null;
  }

  assignAgentHost(agentId: string, hostId: string): { agentId: string; hostId: string } {
    this.#agentHosts.set(agentId, hostId);
    return { agentId, hostId };
  }

  agentHost(agentId: string): string | null {
    return this.#agentHosts.get(agentId) ?? null;
  }
}
