// @vitest-environment node

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { AgentMemoryStore } from "./agent-memory-store";
import { runCauseEffect } from "./effect-boundary";
import { MarkdownMemorySync } from "./markdown-memory-sync";
import { OpenBotDatabase } from "./openbot-database";

const databases: OpenBotDatabase[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

async function createSetup(): Promise<{ store: AgentMemoryStore; agentsRoot: string; sync: MarkdownMemorySync }> {
  const root = mkdtempSync(join(tmpdir(), "openbot-memory-sync-"));
  tempDirs.push(root);
  const database = new OpenBotDatabase(join(root, "db"));
  await runCauseEffect(database.initialize());
  databases.push(database);
  const store = new AgentMemoryStore(database);
  const agentsRoot = join(root, "agents");
  const sync = new MarkdownMemorySync(store, { agentsRoot });
  return { store, agentsRoot, sync };
}

describe("MarkdownMemorySync", () => {
  it("exports memories to MEMORY.md and round-trips without spurious updates", async () => {
    const { store, sync } = await createSetup();
    const m1 = store.createManual("agent-1", "Prefer TypeScript strict mode.");
    store.createManual("agent-1", "Run focused Vitest suites first.");

    const exported = await Effect.runPromise(sync.exportMemoriesToMarkdown("agent-1"));
    expect(exported.count).toBe(2);
    expect(exported.sha256.length).toBe(64);
    const content = readFileSync(exported.path, "utf8");
    expect(content).toContain(`## ${m1.id}`);
    expect(content).toContain(`<!-- openbot:updatedAt=${m1.updatedAt}`);
    expect(content).toContain("Prefer TypeScript strict mode.");

    const imported = await Effect.runPromise(sync.importMarkdownChanges("agent-1"));
    expect(imported).toEqual({ created: 0, updated: 0, conflicts: [] });
  });

  it("imports clean external edits and new sections from MEMORY.md", async () => {
    const { store, sync } = await createSetup();
    const m1 = store.createManual("agent-1", "Original preference.");
    const exported = await Effect.runPromise(sync.exportMemoriesToMarkdown("agent-1"));

    const edited = readFileSync(exported.path, "utf8")
      .replace("Original preference.", "Updated preference from editor.")
      .concat("\n## manual-note\nRemember to run Biome before committing.\n");
    writeFileSync(exported.path, edited, "utf8");

    const imported = await Effect.runPromise(sync.importMarkdownChanges("agent-1"));
    expect(imported.created).toBe(1);
    expect(imported.updated).toBe(1);
    expect(imported.conflicts).toHaveLength(0);

    expect(store.get("agent-1", m1.id)?.text).toBe("Updated preference from editor.");
    expect(store.list("agent-1").some((entry) => entry.text === "Remember to run Biome before committing.")).toBe(true);
  });

  it("preserves both sides and reports a conflict on concurrent DB and MEMORY.md edits", async () => {
    const { store, sync } = await createSetup();
    const m1 = store.createManual("agent-1", "Initial fact.");
    const exported = await Effect.runPromise(sync.exportMemoriesToMarkdown("agent-1"));

    // Simulate agent updating the DB memory after MEMORY.md was exported.
    store.updateManual("agent-1", m1.id, "Agent DB edit.");

    // Simulate user editing the same memory section in MEMORY.md using the stale marker.
    const edited = readFileSync(exported.path, "utf8").replace("Initial fact.", "User Markdown edit.");
    writeFileSync(exported.path, edited, "utf8");

    const imported = await Effect.runPromise(sync.importMarkdownChanges("agent-1"));
    expect(imported.updated).toBe(0);
    expect(imported.conflicts).toHaveLength(1);
    expect(imported.conflicts[0]).toMatchObject({
      memoryId: m1.id,
      dbText: "Agent DB edit.",
      markdownText: "User Markdown edit.",
      markdownUpdatedAt: m1.updatedAt,
    });

    // DB memory must not be silently overwritten.
    expect(store.get("agent-1", m1.id)?.text).toBe("Agent DB edit.");
    // Markdown file must still keep the user's edit.
    expect(readFileSync(exported.path, "utf8")).toContain("User Markdown edit.");
  });
});
