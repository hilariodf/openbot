import { isBoolean, isDynamicRecord, isOneOf } from "./runtime-values";

export const FEATURE_PACK_IDS = [
  "crm",
  "near-wallet",
  "google-meet",
  "remote-desktop",
  "local-voice-onnx",
  "messaging",
] as const;
export type FeaturePackId = (typeof FEATURE_PACK_IDS)[number];

export interface FeaturePackStatus {
  readonly id: FeaturePackId;
  readonly enabled: boolean;
  readonly started: boolean;
}

export interface SetFeaturePackEnabledInput {
  readonly id: FeaturePackId;
  readonly enabled: boolean;
}

export function isFeaturePackId(value: unknown): value is FeaturePackId {
  return isOneOf(FEATURE_PACK_IDS, value);
}

export function parseSetFeaturePackEnabledInput(value: unknown): SetFeaturePackEnabledInput {
  if (!isDynamicRecord(value) || !isFeaturePackId(value.id) || !isBoolean(value.enabled)) {
    throw new Error("Invalid feature pack toggle input.");
  }
  return { id: value.id, enabled: value.enabled };
}

export function decodeFeaturePackStatus(value: unknown): FeaturePackStatus {
  if (!isDynamicRecord(value) || !isFeaturePackId(value.id) || !isBoolean(value.enabled) || !isBoolean(value.started)) {
    throw new Error("Invalid feature pack status.");
  }
  return { id: value.id, enabled: value.enabled, started: value.started };
}

export function decodeFeaturePackStatuses(value: unknown): FeaturePackStatus[] {
  if (!Array.isArray(value)) throw new Error("Invalid feature pack status list.");
  return value.map(decodeFeaturePackStatus);
}
