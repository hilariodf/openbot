// @vitest-environment node

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { TabDomainConsentRegistry } from "../../apps/browser-extension/src/tab-domain-consent";
import { DASHBOARD_FILE, DashboardStore } from "./dashboard-store";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("dashboard-store v3 -> v4 & Chrome tab consent (M10)", () => {
  it("upgrades a v3 dashboard file to v4 preserving all cards in a default tab", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openbot-dashboard-v4-"));
    tempDirs.push(dir);
    const filePath = join(dir, DASHBOARD_FILE);
    const legacyV3 = {
      version: 3,
      revision: 4,
      cards: [
        {
          id: "card-1",
          agentId: "agent-1",
          title: "Active KPI",
          body: { kind: "stat", value: "42" },
          cols: 4,
          rows: 2,
          updatedAt: "2026-12-24T00:00:00.000Z",
        },
      ],
    };
    writeFileSync(filePath, `${JSON.stringify(legacyV3, null, 2)}\n`, "utf8");

    const store = new DashboardStore(filePath);
    await Effect.runPromise(store.initialize());
    const snapshot = store.getSnapshot();
    expect(snapshot.revision).toBe(4);
    expect(snapshot.cards).toHaveLength(1);
    expect(snapshot.cards[0]?.id).toBe("card-1");
    expect(snapshot.tabs).toHaveLength(1);
    expect(snapshot.tabs?.[0]?.cardIds).toEqual(["card-1"]);
  });

  it("enforces explicit per-tab/domain consent with instant revocation in Chrome extension", () => {
    const consent = new TabDomainConsentRegistry();
    expect(consent.isAllowed(10, "https://github.com/openbot-hub/openbot")).toBe(false);
    expect(consent.grant(10, "chrome://settings")).toBe(false);
    expect(consent.grant(10, "file:///etc/passwd")).toBe(false);

    expect(consent.grant(10, "https://github.com/openbot-hub/openbot")).toBe(true);
    expect(consent.isAllowed(10, "https://github.com/pulls")).toBe(true);
    // Different tab, subdomain, or different domain must still be denied.
    expect(consent.isAllowed(11, "https://github.com/pulls")).toBe(false);
    expect(consent.isAllowed(10, "https://gist.github.com/")).toBe(false);
    expect(consent.isAllowed(10, "https://mail.google.com/")).toBe(false);

    consent.grant(11, "https://github.com/openbot-hub/openbot");
    consent.revokeTab(10);
    expect(consent.isAllowed(10, "https://github.com/pulls")).toBe(false);
    expect(consent.isAllowed(11, "https://github.com/pulls")).toBe(true);

    consent.revokeDomain("github.com");
    expect(consent.isAllowed(11, "https://github.com/pulls")).toBe(false);
    expect(consent.listGrants()).toHaveLength(0);
  });
});
