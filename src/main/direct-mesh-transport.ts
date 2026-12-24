import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Schema } from "effect";

export class TransportError extends Schema.TaggedError<TransportError>()("TransportError", {
  code: Schema.Literals(["bind_address_denied", "key_pin_mismatch", "auth_failed", "request_failed"]),
  message: Schema.String,
}) {}

export interface DirectListenerOptions {
  readonly host: string;
  readonly port: number;
  readonly hostId: string;
  readonly publicKey: string;
  readonly verifySessionToken: (token: string) => boolean;
  readonly onMessage?: (payload: unknown) => Promise<unknown>;
}

export interface DirectListenerHandle {
  readonly url: string;
  close(): Effect.Effect<void>;
}

export interface DirectPeerClient {
  readonly hostId: string;
  readonly publicKey: string;
  readonly endpointUrl: string;
  send(payload: unknown): Effect.Effect<unknown, TransportError>;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function parseIpv4Octets(address: string): [number, number, number, number] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^[0-9]{1,3}$/u.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  const [a, b, c, d] = nums;
  if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
  return [a, b, c, d];
}

export function isAllowedDirectBindAddress(address: string): boolean {
  const normalized = address.trim().toLowerCase();
  if (normalized === "::1" || normalized === "localhost") return true;
  const octets = parseIpv4Octets(normalized);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT 100.64.0.0/10
  return false;
}

async function readJsonBody(request: IncomingMessage): Promise<DynamicRecord> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buf.byteLength;
    if (bytes > 1024 * 1024) throw new Error("Payload too large.");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.length === 0) return {};
  const parsed = JSON.parse(text);
  if (!isDynamicRecord(parsed)) throw new Error("Expected JSON object payload.");
  return parsed;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function extractBearer(request: IncomingMessage): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

export const startDirectListener = Effect.fn("DirectMesh.startDirectListener")(function* (
  options: DirectListenerOptions,
): Effect.fn.Return<DirectListenerHandle, TransportError> {
  if (!isAllowedDirectBindAddress(options.host)) {
    return yield* new TransportError({
      code: "bind_address_denied",
      message: `Direct mesh listener refuses non-private bind address: ${options.host}`,
    });
  }

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/mesh/identity") {
        sendJson(response, 200, { hostId: options.hostId, publicKey: options.publicKey });
        return;
      }
      if (request.method === "POST" && url.pathname === "/mesh/message") {
        const token = extractBearer(request);
        if (!token || !options.verifySessionToken(token)) {
          sendJson(response, 401, { error: "Unauthorized" });
          return;
        }
        try {
          const payload = await readJsonBody(request);
          const reply = options.onMessage ? await options.onMessage(payload) : { ok: true };
          sendJson(response, 200, reply);
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : "Bad request" });
        }
        return;
      }
      sendJson(response, 404, { error: "Not found" });
    })();
  });

  yield* Effect.tryPromise({
    try: () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(options.port, options.host, () => {
          server.removeListener("error", reject);
          resolve();
        });
      }),
    catch: (error) =>
      new TransportError({
        code: "request_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    return yield* new TransportError({ code: "request_failed", message: "Expected TCP listener address." });
  }
  const tcpAddress: AddressInfo = address;
  const hostLiteral = options.host.includes(":") ? `[${options.host}]` : options.host;
  return {
    url: `http://${hostLiteral}:${tcpAddress.port}`,
    close: () =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      ),
  };
});

export const connectDirectPeer = Effect.fn("DirectMesh.connectDirectPeer")(function* (target: {
  readonly endpointUrl: string;
  readonly pinnedPublicKey: string;
  readonly sessionToken: string;
}): Effect.fn.Return<DirectPeerClient, TransportError> {
  const baseUrl = target.endpointUrl.replace(/\/+$/u, "");
  const identityResponse = yield* Effect.tryPromise({
    try: async () => {
      const res = await fetch(`${baseUrl}/mesh/identity`, { method: "GET" });
      if (!res.ok) throw new Error(`Identity request failed: HTTP ${res.status}`);
      return res.json();
    },
    catch: (error) =>
      new TransportError({
        code: "request_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
  });

  if (
    !isDynamicRecord(identityResponse) ||
    typeof identityResponse.hostId !== "string" ||
    typeof identityResponse.publicKey !== "string"
  ) {
    return yield* new TransportError({ code: "request_failed", message: "Invalid peer identity response." });
  }

  if (!safeEqual(identityResponse.publicKey, target.pinnedPublicKey)) {
    return yield* new TransportError({
      code: "key_pin_mismatch",
      message: "Peer public key does not match the pinned P-256 identity.",
    });
  }

  // Verify session token immediately via a ping check so invalid credentials fail fast.
  const authCheck = yield* Effect.tryPromise({
    try: async () => {
      const res = await fetch(`${baseUrl}/mesh/message`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${target.sessionToken}`,
        },
        body: JSON.stringify({ type: "ping" }),
      });
      return res.status;
    },
    catch: (error) =>
      new TransportError({
        code: "request_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
  });

  if (authCheck === 401 || authCheck === 403) {
    return yield* new TransportError({ code: "auth_failed", message: "Peer rejected session token." });
  }

  return {
    hostId: identityResponse.hostId,
    publicKey: identityResponse.publicKey,
    endpointUrl: baseUrl,
    send: (payload: unknown) =>
      Effect.tryPromise({
        try: async () => {
          const res = await fetch(`${baseUrl}/mesh/message`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${target.sessionToken}`,
            },
            body: JSON.stringify(payload),
          });
          if (res.status === 401 || res.status === 403) {
            throw new TransportError({ code: "auth_failed", message: "Peer rejected session token." });
          }
          if (!res.ok) throw new Error(`Direct mesh send failed: HTTP ${res.status}`);
          return res.json();
        },
        catch: (error) =>
          error instanceof TransportError
            ? error
            : new TransportError({
                code: "request_failed",
                message: error instanceof Error ? error.message : String(error),
              }),
      }),
  };
});
