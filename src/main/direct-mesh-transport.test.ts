// @vitest-environment node

import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { connectDirectPeer, isAllowedDirectBindAddress, startDirectListener } from "./direct-mesh-transport";

describe("direct-mesh-transport (M7A)", () => {
  it("allows loopback, RFC1918 LAN, and Tailscale CGNAT addresses only", () => {
    expect(isAllowedDirectBindAddress("127.0.0.1")).toBe(true);
    expect(isAllowedDirectBindAddress("::1")).toBe(true);
    expect(isAllowedDirectBindAddress("10.0.0.5")).toBe(true);
    expect(isAllowedDirectBindAddress("172.16.4.2")).toBe(true);
    expect(isAllowedDirectBindAddress("172.31.255.1")).toBe(true);
    expect(isAllowedDirectBindAddress("192.168.1.42")).toBe(true);
    expect(isAllowedDirectBindAddress("100.64.0.1")).toBe(true);
    expect(isAllowedDirectBindAddress("100.127.255.254")).toBe(true);

    expect(isAllowedDirectBindAddress("8.8.8.8")).toBe(false);
    expect(isAllowedDirectBindAddress("1.1.1.1")).toBe(false);
    expect(isAllowedDirectBindAddress("100.128.0.1")).toBe(false);
    expect(isAllowedDirectBindAddress("172.32.0.1")).toBe(false);
    expect(isAllowedDirectBindAddress("0.0.0.0")).toBe(false);
  });

  it("refuses starting direct listener on public bind address", async () => {
    const refused = await Effect.runPromise(
      Effect.result(
        startDirectListener({
          host: "8.8.8.8",
          port: 0,
          hostId: "host-a",
          publicKey: "pub-a",
          verifySessionToken: () => true,
        }),
      ),
    );
    expect(Result.isFailure(refused)).toBe(true);
    if (Result.isFailure(refused)) {
      expect(refused.failure.code).toBe("bind_address_denied");
    }
  });

  it("connects over loopback with matching P-256 key pin and rejects mismatched key", async () => {
    const listener = await Effect.runPromise(
      startDirectListener({
        host: "127.0.0.1",
        port: 0,
        hostId: "host-alpha",
        publicKey: "pinned-pub-key-alpha",
        verifySessionToken: (token) => token === "valid-session-token",
        onMessage: async (payload) => ({ echoed: true, received: payload }),
      }),
    );

    try {
      const client = await Effect.runPromise(
        connectDirectPeer({
          endpointUrl: listener.url,
          pinnedPublicKey: "pinned-pub-key-alpha",
          sessionToken: "valid-session-token",
        }),
      );
      expect(client.hostId).toBe("host-alpha");
      expect(client.publicKey).toBe("pinned-pub-key-alpha");

      const reply = await Effect.runPromise(client.send({ hello: "mesh" }));
      expect(reply).toEqual({ echoed: true, received: { hello: "mesh" } });

      const mismatched = await Effect.runPromise(
        Effect.result(
          connectDirectPeer({
            endpointUrl: listener.url,
            pinnedPublicKey: "wrong-key",
            sessionToken: "valid-session-token",
          }),
        ),
      );
      expect(Result.isFailure(mismatched)).toBe(true);
      if (Result.isFailure(mismatched)) {
        expect(mismatched.failure.code).toBe("key_pin_mismatch");
      }

      const unauthorized = await Effect.runPromise(
        Effect.result(
          connectDirectPeer({
            endpointUrl: listener.url,
            pinnedPublicKey: "pinned-pub-key-alpha",
            sessionToken: "bad-token",
          }),
        ),
      );
      expect(Result.isFailure(unauthorized)).toBe(true);
      if (Result.isFailure(unauthorized)) {
        expect(unauthorized.failure.code).toBe("auth_failed");
      }
    } finally {
      await Effect.runPromise(listener.close());
    }
  });
});
