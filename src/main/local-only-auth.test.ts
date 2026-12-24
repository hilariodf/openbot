// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Result } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { LocalOnlyAuthService } from "./local-only-auth";
import type { SecretCipher } from "./provider-credential-store";
import { isLocalOnlyModeRequested, takeServerModeEnvironment } from "./server-mode";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

const passthroughCipher: SecretCipher = {
  encrypt: (value) => Buffer.from(value, "utf8"),
  decrypt: (value) => value.toString("utf8"),
};

function createService(nowRef: { ms: number }): LocalOnlyAuthService {
  const dir = mkdtempSync(join(tmpdir(), "openbot-local-auth-"));
  tempDirs.push(dir);
  return new LocalOnlyAuthService({
    keyPath: join(dir, "host-key.json"),
    cipher: passthroughCipher,
    now: () => new Date(nowRef.ms),
  });
}

describe("LocalOnlyAuthService (M7A)", () => {
  it("creates persistent P-256 local host identity with fingerprint without openbot.run credentials", async () => {
    const nowRef = { ms: Date.parse("2026-12-24T10:00:00.000Z") };
    const service = createService(nowRef);
    const first = await Effect.runPromise(service.createLocalHostIdentity());
    const second = await Effect.runPromise(service.createLocalHostIdentity());

    expect(first.mode).toBe("local-only");
    expect(first.hostId).toBe(second.hostId);
    expect(first.publicKey).toBe(second.publicKey);
    expect(first.fingerprint.length).toBeGreaterThanOrEqual(16);
  });

  it("pairing ticket expires after 5 minutes and cannot be redeemed twice", async () => {
    const nowRef = { ms: Date.parse("2026-12-24T10:00:00.000Z") };
    const service = createService(nowRef);
    await Effect.runPromise(service.createLocalHostIdentity());

    const ticket = await Effect.runPromise(service.createPairingTicket("http://127.0.0.1:4190"));
    expect(Date.parse(ticket.expiresAt) - nowRef.ms).toBe(5 * 60 * 1000);

    // First redemption succeeds
    const redeemed = await Effect.runPromise(
      service.redeemPairingTicket({
        ticketToken: ticket.oneTimeToken,
        clientPublicKey: "client-pub-key-1",
        label: "MacBook Pro",
      }),
    );
    expect(redeemed.peerId.length).toBeGreaterThan(0);
    expect(redeemed.sessionToken.length).toBeGreaterThan(20);

    // Second redemption of the same one-time token fails
    const replay = await Effect.runPromise(
      Effect.result(
        service.redeemPairingTicket({
          ticketToken: ticket.oneTimeToken,
          clientPublicKey: "client-pub-key-2",
          label: "Attacker",
        }),
      ),
    );
    expect(Result.isFailure(replay)).toBe(true);
    if (Result.isFailure(replay)) {
      expect(replay.failure.code).toBe("ticket_invalid");
    }

    // Ticket expired after 5 minutes + 1s fails
    const expiringTicket = await Effect.runPromise(service.createPairingTicket("http://192.168.1.5:4190"));
    nowRef.ms += 5 * 60 * 1000 + 1_000;
    const expired = await Effect.runPromise(
      Effect.result(
        service.redeemPairingTicket({
          ticketToken: expiringTicket.oneTimeToken,
          clientPublicKey: "client-pub-key-3",
          label: "Late client",
        }),
      ),
    );
    expect(Result.isFailure(expired)).toBe(true);
    if (Result.isFailure(expired)) {
      expect(expired.failure.code).toBe("ticket_expired");
    }
  });

  it("detects local-only mode flag and environment variable in server-mode", () => {
    expect(isLocalOnlyModeRequested({}, [])).toBe(false);
    expect(isLocalOnlyModeRequested({ OPENBOT_LOCAL_ONLY: "1" }, [])).toBe(true);
    expect(isLocalOnlyModeRequested({}, ["--local-only"])).toBe(true);

    const env = takeServerModeEnvironment(
      { OPENBOT_SERVER: "1", OPENBOT_LOCAL_ONLY: "1", XDG_RUNTIME_DIR: "/run/user/1000" },
      true,
      "linux",
    );
    expect(env?.localOnly).toBe(true);
  });
});
