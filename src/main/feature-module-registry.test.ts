// @vitest-environment node

import { FEATURE_PACK_IDS } from "@openbot/contracts/feature-packs";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { FeatureModuleRegistry } from "./feature-module-registry";

describe("FeatureModuleRegistry (M8)", () => {
  it("supports lazy init, idempotent enable/disable, and preserves state cleanly when disabled", async () => {
    let starts = 0;
    let stops = 0;
    const registry = new FeatureModuleRegistry();
    registry.register({
      id: "crm",
      start: () =>
        Effect.sync(() => {
          starts += 1;
        }),
      stop: () =>
        Effect.sync(() => {
          stops += 1;
        }),
    });

    // Lazy: registered but not started until enabled.
    expect(registry.status("crm")).toEqual({ id: "crm", enabled: false, started: false });
    expect(starts).toBe(0);

    await Effect.runPromise(registry.enable("crm"));
    await Effect.runPromise(registry.enable("crm"));
    expect(starts).toBe(1);
    expect(registry.status("crm")).toEqual({ id: "crm", enabled: true, started: true });

    await Effect.runPromise(registry.disable("crm"));
    await Effect.runPromise(registry.disable("crm"));
    expect(stops).toBe(1);
    expect(registry.status("crm")).toEqual({ id: "crm", enabled: false, started: false });
  });

  it("lists all known feature pack IDs cleanly", () => {
    expect(FEATURE_PACK_IDS).toEqual([
      "crm",
      "near-wallet",
      "google-meet",
      "remote-desktop",
      "local-voice-onnx",
      "messaging",
    ]);
    const registry = new FeatureModuleRegistry();
    const list = registry.list();
    expect(list.map((entry) => entry.id)).toEqual([...FEATURE_PACK_IDS]);
  });
});
