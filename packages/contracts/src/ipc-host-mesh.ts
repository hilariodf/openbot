import { isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const HOST_IDENTITY_MODES = ["local-only", "account"] as const;
export type HostIdentityMode = (typeof HOST_IDENTITY_MODES)[number];

export const HOST_MESH_LIMITS = {
  maxIdLength: 128,
  maxLabelLength: 120,
  maxUrlLength: 512,
  maxKeyLength: 512,
  maxPeers: 128,
  pairingTicketTtlMs: 5 * 60 * 1000,
} as const;

export interface LocalHostIdentity {
  readonly hostId: string;
  readonly publicKey: string;
  readonly fingerprint: string;
  readonly mode: HostIdentityMode;
}

export interface DirectPairingTicket {
  readonly hostId: string;
  readonly endpointUrl: string;
  readonly publicKey: string;
  readonly oneTimeToken: string;
  readonly expiresAt: string;
}

export interface MeshPeerRecord {
  readonly peerId: string;
  readonly label: string;
  readonly publicKey: string;
  readonly endpointUrl: string;
  readonly online: boolean;
  readonly latencyMs: number | null;
  readonly pairedAt: string;
}

export interface CreatePairingTicketInput {
  readonly endpointUrl: string;
}

export interface PairMeshPeerInput {
  readonly endpointUrl: string;
  readonly ticketToken: string;
  readonly clientPublicKey: string;
  readonly label: string;
}

export interface PairMeshPeerResult {
  readonly peerId: string;
  readonly sessionToken: string;
}

export interface RemoveMeshPeerInput {
  readonly peerId: string;
}

export interface AssignAgentHostInput {
  readonly agentId: string;
  readonly hostId: string;
}

function parseBoundedText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.trim().length === 0 || value.length > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.trim();
}

export function isHostIdentityMode(value: unknown): value is HostIdentityMode {
  return isOneOf(HOST_IDENTITY_MODES, value);
}

export function parseCreatePairingTicketInput(value: unknown): CreatePairingTicketInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid pairing ticket input.");
  return { endpointUrl: parseBoundedText(value.endpointUrl, HOST_MESH_LIMITS.maxUrlLength, "endpointUrl") };
}

export function parsePairMeshPeerInput(value: unknown): PairMeshPeerInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid pair mesh peer input.");
  return {
    endpointUrl: parseBoundedText(value.endpointUrl, HOST_MESH_LIMITS.maxUrlLength, "endpointUrl"),
    ticketToken: parseBoundedText(value.ticketToken, 256, "ticketToken"),
    clientPublicKey: parseBoundedText(value.clientPublicKey, HOST_MESH_LIMITS.maxKeyLength, "clientPublicKey"),
    label: parseBoundedText(value.label, HOST_MESH_LIMITS.maxLabelLength, "label"),
  };
}

export function parseRemoveMeshPeerInput(value: unknown): RemoveMeshPeerInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid remove mesh peer input.");
  return { peerId: parseBoundedText(value.peerId, HOST_MESH_LIMITS.maxIdLength, "peerId") };
}

export function parseAssignAgentHostInput(value: unknown): AssignAgentHostInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid assign agent host input.");
  return {
    agentId: parseBoundedText(value.agentId, HOST_MESH_LIMITS.maxIdLength, "agentId"),
    hostId: parseBoundedText(value.hostId, HOST_MESH_LIMITS.maxIdLength, "hostId"),
  };
}

export function decodeLocalHostIdentity(value: unknown): LocalHostIdentity {
  if (!isDynamicRecord(value) || !isHostIdentityMode(value.mode)) {
    throw new Error("Invalid local host identity.");
  }
  return {
    hostId: parseBoundedText(value.hostId, HOST_MESH_LIMITS.maxIdLength, "hostId"),
    publicKey: parseBoundedText(value.publicKey, HOST_MESH_LIMITS.maxKeyLength, "publicKey"),
    fingerprint: parseBoundedText(value.fingerprint, 128, "fingerprint"),
    mode: value.mode,
  };
}

export function decodeDirectPairingTicket(value: unknown): DirectPairingTicket {
  if (!isDynamicRecord(value)) throw new Error("Invalid direct pairing ticket.");
  return {
    hostId: parseBoundedText(value.hostId, HOST_MESH_LIMITS.maxIdLength, "hostId"),
    endpointUrl: parseBoundedText(value.endpointUrl, HOST_MESH_LIMITS.maxUrlLength, "endpointUrl"),
    publicKey: parseBoundedText(value.publicKey, HOST_MESH_LIMITS.maxKeyLength, "publicKey"),
    oneTimeToken: parseBoundedText(value.oneTimeToken, 256, "oneTimeToken"),
    expiresAt: parseBoundedText(value.expiresAt, 64, "expiresAt"),
  };
}

export function decodeMeshPeerRecord(value: unknown): MeshPeerRecord {
  if (!isDynamicRecord(value) || typeof value.online !== "boolean") {
    throw new Error("Invalid mesh peer record.");
  }
  const latencyMs =
    value.latencyMs === null || value.latencyMs === undefined
      ? null
      : typeof value.latencyMs === "number" && Number.isFinite(value.latencyMs) && value.latencyMs >= 0
        ? value.latencyMs
        : null;
  return {
    peerId: parseBoundedText(value.peerId, HOST_MESH_LIMITS.maxIdLength, "peerId"),
    label: parseBoundedText(value.label, HOST_MESH_LIMITS.maxLabelLength, "label"),
    publicKey: parseBoundedText(value.publicKey, HOST_MESH_LIMITS.maxKeyLength, "publicKey"),
    endpointUrl: parseBoundedText(value.endpointUrl, HOST_MESH_LIMITS.maxUrlLength, "endpointUrl"),
    online: value.online,
    latencyMs,
    pairedAt: parseBoundedText(value.pairedAt, 64, "pairedAt"),
  };
}

export function decodeMeshPeerRecords(value: unknown): MeshPeerRecord[] {
  if (!Array.isArray(value)) throw new Error("Invalid mesh peer list.");
  return value.map(decodeMeshPeerRecord);
}

export function decodePairMeshPeerResult(value: unknown): PairMeshPeerResult {
  if (!isDynamicRecord(value)) throw new Error("Invalid pair mesh peer result.");
  return {
    peerId: parseBoundedText(value.peerId, HOST_MESH_LIMITS.maxIdLength, "peerId"),
    sessionToken: parseBoundedText(value.sessionToken, 256, "sessionToken"),
  };
}
