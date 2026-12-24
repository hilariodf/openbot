import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { MemoryEntry } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { isPathInside } from "./path-containment";

const logger = createOpenBotLogger("markdown-memory-sync");

export interface MemoryStoreLike {
  list(ownerId: string): MemoryEntry[];
  get(ownerId: string, memoryId: string): MemoryEntry | null;
  createManual(ownerId: string, text: string): MemoryEntry;
  updateManual(ownerId: string, memoryId: string, text: string): MemoryEntry;
}

export interface MemorySyncConflict {
  readonly memoryId: string;
  readonly dbUpdatedAt: string;
  readonly markdownUpdatedAt: string;
  readonly dbText: string;
  readonly markdownText: string;
}

export interface ExportMemoriesResult {
  readonly path: string;
  readonly count: number;
  readonly sha256: string;
}

export interface ImportMarkdownResult {
  readonly created: number;
  readonly updated: number;
  readonly conflicts: readonly MemorySyncConflict[];
}

export interface MarkdownMemorySyncOptions {
  readonly agentsRoot?: string | undefined;
}

interface ParsedSection {
  readonly memoryId: string;
  readonly updatedAt: string | null;
  readonly sha256: string | null;
  readonly text: string;
}

const SECTION_HEADING = /^##\s+([^\r\n]+?)\s*$/u;
const META_COMMENT = /^<!--\s*openbot:updatedAt=([^\s>]+)(?:\s+sha256=([a-f0-9]+))?\s*-->$/u;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function defaultAgentsRoot(): string {
  return join(homedir(), "OpenBot", "Agents");
}

function sanitizeAgentSegment(agentId: string): string {
  const cleaned = agentId.trim();
  if (cleaned.length === 0 || cleaned.includes("/") || cleaned.includes("\\") || cleaned.includes("..")) {
    throw new Error(`Invalid agentId for MEMORY.md sync: ${agentId}`);
  }
  return cleaned;
}

export function renderMemoriesMarkdown(entries: readonly MemoryEntry[]): string {
  const lines: string[] = ["# Agent Memories", ""];
  for (const entry of entries) {
    const normalizedText = entry.text.trim();
    lines.push(`## ${entry.id}`);
    lines.push(`<!-- openbot:updatedAt=${entry.updatedAt} sha256=${sha256Hex(normalizedText)} -->`);
    lines.push(normalizedText);
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function parseMemoriesMarkdown(markdown: string): ParsedSection[] {
  const sections: ParsedSection[] = [];
  const lines = markdown.split(/\r?\n/u);
  let currentId: string | null = null;
  let currentUpdatedAt: string | null = null;
  let currentSha256: string | null = null;
  let bodyLines: string[] = [];

  const flush = () => {
    if (currentId === null) return;
    const text = bodyLines.join("\n").trim();
    if (text.length > 0) {
      sections.push({
        memoryId: currentId,
        updatedAt: currentUpdatedAt,
        sha256: currentSha256,
        text,
      });
    }
    currentId = null;
    currentUpdatedAt = null;
    currentSha256 = null;
    bodyLines = [];
  };

  for (const line of lines) {
    const heading = SECTION_HEADING.exec(line);
    if (heading?.[1]) {
      flush();
      currentId = heading[1].trim();
      continue;
    }
    if (currentId === null) continue;
    if (bodyLines.length === 0 && currentUpdatedAt === null) {
      const meta = META_COMMENT.exec(line.trim());
      if (meta?.[1]) {
        currentUpdatedAt = meta[1];
        currentSha256 = meta[2] ?? null;
        continue;
      }
    }
    bodyLines.push(line);
  }
  flush();
  return sections;
}

export class MarkdownMemorySync {
  readonly #store: MemoryStoreLike;
  readonly #agentsRoot: string;

  constructor(store: MemoryStoreLike, options: MarkdownMemorySyncOptions = {}) {
    this.#store = store;
    this.#agentsRoot = options.agentsRoot ?? defaultAgentsRoot();
  }

  async #resolveMemoryFilePath(agentId: string): Promise<string> {
    const segment = sanitizeAgentSegment(agentId);
    await mkdir(this.#agentsRoot, { recursive: true });
    const rootReal = await realpath(this.#agentsRoot);
    const agentDir = resolve(rootReal, segment);
    if (!isPathInside(rootReal, agentDir) || agentDir === rootReal) {
      throw new Error(`MEMORY.md directory escapes agents root for agent ${agentId}.`);
    }
    await mkdir(agentDir, { recursive: true });
    const agentDirReal = await realpath(agentDir);
    if (!isPathInside(rootReal, agentDirReal)) {
      throw new Error(`MEMORY.md directory resolves outside agents root for agent ${agentId}.`);
    }
    return join(agentDirReal, "MEMORY.md");
  }

  exportMemoriesToMarkdown(agentId: string): Effect.Effect<ExportMemoriesResult, Error> {
    return Effect.tryPromise({
      try: async () => {
        const path = await this.#resolveMemoryFilePath(agentId);
        const entries = this.#store.list(agentId);
        const markdown = renderMemoriesMarkdown(entries);
        await writeFile(path, markdown, "utf8");
        return {
          path,
          count: entries.length,
          sha256: sha256Hex(markdown),
        };
      },
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    });
  }

  importMarkdownChanges(agentId: string): Effect.Effect<ImportMarkdownResult, Error> {
    return Effect.tryPromise({
      try: async () => {
        const path = await this.#resolveMemoryFilePath(agentId);
        let markdown: string;
        try {
          markdown = await readFile(path, "utf8");
        } catch (error) {
          if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") {
            return { created: 0, updated: 0, conflicts: [] };
          }
          throw error;
        }

        const sections = parseMemoriesMarkdown(markdown);
        let created = 0;
        let updated = 0;
        const conflicts: MemorySyncConflict[] = [];

        for (const section of sections) {
          const existing = this.#store.get(agentId, section.memoryId);
          if (!existing) {
            this.#store.createManual(agentId, section.text);
            created += 1;
            continue;
          }

          const dbText = existing.text.trim();
          const mdText = section.text.trim();
          if (dbText === mdText) continue;

          const staleTimestamp = section.updatedAt !== null && existing.updatedAt !== section.updatedAt;
          const staleHash = section.sha256 !== null && sha256Hex(dbText) !== section.sha256;
          if (staleTimestamp || staleHash) {
            const conflict: MemorySyncConflict = {
              memoryId: existing.id,
              dbUpdatedAt: existing.updatedAt,
              markdownUpdatedAt: section.updatedAt ?? "",
              dbText,
              markdownText: mdText,
            };
            conflicts.push(conflict);
            logger.warn("MEMORY.md conflict detected; preserving both versions.", {
              agentId,
              memoryId: existing.id,
              dbUpdatedAt: existing.updatedAt,
              markdownUpdatedAt: conflict.markdownUpdatedAt,
            });
            continue;
          }

          this.#store.updateManual(agentId, existing.id, mdText);
          updated += 1;
        }

        return { created, updated, conflicts };
      },
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    });
  }
}
