# Fase 2: Modo Dev (`git worktree` + Diff Review), RAG Híbrido Local, Branching Nativo e Evals (M4–M6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Equipar o OpenBot com fluxo de engenharia concorrente seguro (`git worktree` automático por tarefa + Diff Review inline — M4), base de conhecimento híbrida local (FTS5 + vetores ONNX + `MEMORY.md` bidirecional — M5), e qualidade/exploração de agentes (fork nativo Claude/Codex sobre o branching existente + suíte de Evals e Replay — M6).

**Architecture:** Reaproveita padrões já validados no checkout `0b33e0f`: processos host isolados para ONNX (seguindo `src/main/voice-speech-host.ts` / `voice-speech-host-process.ts`), a tabela de links de branch existente (`0048-agent-thread-branch.ts` + `agent-thread-branches-v1.ts`), o `forkSession` já importado em `src/backend/claude-client.ts` e o `"thread/fork"` em `src/backend/app-server-client.ts`.

**Tech Stack:** TypeScript 7, Effect 4.2.1, `node:sqlite` (FTS5 + blobs Float32), processo host ONNX isolado, Git CLI (via `execFile` seguro sem shell), SolidJS 2, Biome 2.5.13, Vitest 4.

**Spec:** [Roadmap Mestre M1–M10](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-openbot-enhancements-roadmap.md) (commit base `0b33e0febb1991df2f168a779fc0d65f02e7404e`).

## Global Constraints

- Respeitar pureza de `@openbot/contracts`, regras anti-slop do Biome (`no-module-mocking`: usar repositórios Git temporários reais em testes!), e sincronização completa de `IPC_ENDPOINTS` + `preload` + `mock-openbot.ts` + Team API.
- Novas migrações desta fase: `0090-local-rag-index.ts` e `0091-agent-evals.ts`, anexadas após `0089` em `src/backend/migrations/registry.ts`.
- Operações Git nunca podem concatenar strings em shell (`sh -c`); sempre usar `execFile("git", [...args])` com validação de path containment (`src/backend/path-containment.ts`).
- `MEMORY.md` e o RAG local nunca indexam pastas fora das raízes explicitamente autorizadas pelo usuário e sempre aplicam `redactSecrets` antes de expor trechos em ferramentas de agente.

## Review Focus

1. **Worktree em repositório com alterações não commitadas ou submódulos (M4):** criar um worktree a partir de `HEAD` deve alertar sobre o *dirty index* do checkout principal sem descartá-lo, e recusar limpeza automática (`remove`) de worktree com alterações não commitadas sem confirmação explícita.
2. **Path traversal em diff/stage/revert (M4):** caminhos relativos como `../../etc/passwd` ou symlinks apontando para fora do worktree devem falhar antes de chamar `git`.
3. **Conflito de edição simultânea em `MEMORY.md` (M5):** se o usuário editar `MEMORY.md` no disco ao mesmo tempo que o agente grava uma memória via tool, detectar divergência de `mtime`/hash, preservar ambos os lados em vez de sobrescrever silenciosamente e registrar evento de conflito.
4. **Indisponibilidade do modelo ONNX de embeddings (M5):** se o pacote/modelo ONNX ainda não estiver baixado ou falhar no host isolado, degradar graciosamente para busca lexical FTS5 (BM25) em vez de quebrar `openbot.knowledge_search` ou bloquear o boot do app.
5. **Fork nativo em sessão ausente/expirada no provedor (M6):** se o arquivo de sessão do Claude ou a thread do Codex não existir mais localmente ao ramificar, cair automaticamente no fallback de *transcript handoff* já documentado em `plans/010-branch-a-conversation.md` sem falhar a criação do branch.

---

## Parte A — M4: `git worktree` Automático por Tarefa + Diff Review Inline

### Task 1: Contratos e Serviços `git-worktree-service.ts` / `git-diff-service.ts`

**Files:**
- Create: `packages/contracts/src/ipc-git-workspace.ts`
- Create: `packages/contracts/src/team-protocol/git-worktree-v1.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (grupo `gitWorkspace`)
- Create: `src/backend/agent-threads/git-worktree-service.ts`
- Create: `src/backend/agent-threads/git-diff-service.ts`
- Test: `src/backend/agent-threads/git-worktree-service.test.ts`

**Interfaces:**
- Produces:
  - `WORKTREES_ROOT = "~/OpenBot/Worktrees"` (resolvido via `workspace-paths.ts`)
  - `createThreadWorktree(input: { repoPath: string; threadId: string; branchName?: string; baseRef?: string }): Effect.Effect<{ worktreePath: string; branchName: string; baseCommit: string; sourceDirty: boolean }, GitWorkspaceError>`
  - `removeThreadWorktree(input: { worktreePath: string; force?: boolean }): Effect.Effect<void, GitWorkspaceError>`
  - `readWorktreeDiff(worktreePath: string): Effect.Effect<GitDiffSnapshot, GitWorkspaceError>`
  - `applyFileAction(input: { worktreePath: string; path: string; action: "stage" | "unstage" | "discard" }): Effect.Effect<void, GitWorkspaceError>`
  - `createPullRequestCommand(input: { worktreePath: string; title: string; body: string; base?: string }): Effect.Effect<{ url: string }, GitWorkspaceError>` (usando `gh` se disponível, senão retorna branch pronta)
  - Capability Team API: `git-worktree-v1`.

- [ ] **Step 1: Escrever testes TDD usando `git init` em diretório temporário real**
  - `test("creates isolated worktree and branch per threadId without modifying main checkout")`
  - `test("reports sourceDirty=true when main checkout has uncommitted edits")` *(Review Focus #1)*
  - `test("refuses removing dirty worktree unless force=true")` *(Review Focus #1)*
  - `test("rejects path traversal in stage/discard actions")` *(Review Focus #2)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar contratos e os dois serviços usando `execFile("git", ...)` e `path-containment.ts`**
- [ ] **Step 4: Rodar testes + lint + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent-threads/git-worktree-service.test.ts && biome check --config-path=biome.full.json src/backend/agent-threads/git-worktree-service.ts src/backend/agent-threads/git-diff-service.ts && bun run typecheck:contracts && bun run typecheck:node`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-git-workspace.ts packages/contracts/src/team-protocol/git-worktree-v1.ts packages/contracts/src/ipc-endpoints.ts src/backend/agent-threads/git-worktree-service.ts src/backend/agent-threads/git-diff-service.ts src/backend/agent-threads/git-worktree-service.test.ts
git commit -m "feat(git): add per-thread git worktree and diff services"
```

---

### Task 2: IPC, Team API e Painel `DiffReviewPanel.tsx` com Comentários Inline

**Files:**
- Create: `src/main/ipc/git-workspace-handlers.ts`
- Create: `src/main/team-api/route-git-worktree.ts`
- Modify: `src/main/team-api/dependencies.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/preview/mock-openbot.ts`
- Create: `packages/ui/src/features/code-review/DiffReviewPanel.tsx`
- Modify: `src/renderer/src/features/agent-threads/` (toggle "Isolar em git worktree" ao abrir tarefa em repositório + abertura do painel de review)
- Test: `src/main/team-api/route-git-worktree.test.ts`

**Interfaces:**
- Consumes: serviços da Task 1.
- Produces: painel unified/split com campo de comentário inline por linha/hunk que envia instrução formatada (`arquivo:linha — comentário`) diretamente para a fila da thread dona do worktree, além de botões `Stage`, `Unstage`, `Discard` e `Open PR`.

- [ ] **Step 1: Escrever teste de rota Team API validando autorização e capability `git-worktree-v1`**
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar handlers, rota, preload, mock e `DiffReviewPanel.tsx`**
- [ ] **Step 4: Verificar teste, IPC coverage e typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/main/team-api/route-git-worktree.test.ts src/main/ipc-channel-coverage.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/ipc/git-workspace-handlers.ts src/main/team-api/route-git-worktree.ts src/main/team-api/dependencies.ts src/main/index.ts src/preload/index.ts src/renderer/src/preview/mock-openbot.ts packages/ui/src/features/code-review/DiffReviewPanel.tsx src/main/team-api/route-git-worktree.test.ts
git commit -m "feat(git): wire git worktree IPC, Team API, and inline diff review UI"
```

---

## Parte B — M5: RAG Híbrido Local (FTS5 + ONNX) & `MEMORY.md` Bidirecional

### Task 3: Contratos e Migração `0090` do Índice RAG Local

**Files:**
- Create: `packages/contracts/src/ipc-local-rag.ts`
- Create: `packages/contracts/src/team-protocol/local-rag-v1.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (grupo `localRag`)
- Create: `src/backend/migrations/0090-local-rag-index.ts`
- Modify: `src/backend/migrations/registry.ts` (anexar `migration0090`)
- Test: `src/backend/local-rag-migration.test.ts`

**Interfaces:**
- Produces:
  - Tabelas: `rag_sources` (`source_id`, `scope` IN `'server'|'agent'`, `owner_id`, `root_path`, `enabled`, `last_indexed_at`), `rag_documents` (`doc_id`, `source_id`, `rel_path`, `sha256`, `mtime_ms`, `byte_size`), `rag_chunks` (`chunk_id`, `doc_id`, `ordinal`, `text`, `embedding_blob` BLOB nullable, `embedding_model` TEXT nullable), e tabela virtual `rag_chunks_fts` (FTS5 sobre `text`).
  - Capability Team API: `local-rag-v1`.

- [ ] **Step 1: Escrever teste da migração `0090` incluindo consulta FTS5**
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Criar contratos e migração `0090`**
- [ ] **Step 4: Validar migração e paridade de schema**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/local-rag-migration.test.ts src/backend/openbot-database-schema-parity.test.ts && bun run typecheck:contracts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-local-rag.ts packages/contracts/src/team-protocol/local-rag-v1.ts packages/contracts/src/ipc-endpoints.ts src/backend/migrations/0090-local-rag-index.ts src/backend/migrations/registry.ts src/backend/local-rag-migration.test.ts
git commit -m "feat(rag): add local RAG contracts and migration 0090 with FTS5"
```

---

### Task 4: Host ONNX Isolado de Embeddings, `local-knowledge-index.ts` e Ferramenta `openbot.knowledge_search`

**Files:**
- Create: `src/main/embedding-host-protocol.ts`
- Create: `src/main/embedding-host.ts` (mesmo padrão de processo isolado de `src/main/voice-speech-host.ts`)
- Create: `src/main/embedding-host-process.ts`
- Create: `src/backend/local-knowledge-index.ts` (chunking, SHA-256 incremental, busca híbrida RRF `bm25 + cosine`)
- Modify: `src/backend/agent/tool-catalog.ts` e `src/backend/agent/openbot-tool-router.ts` (registrar `openbot.knowledge_search`)
- Create: `src/main/ipc/local-rag-handlers.ts`, `src/main/team-api/route-local-rag.ts`
- Modify: `src/main/team-api/dependencies.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/preview/mock-openbot.ts`
- Test: `src/backend/local-knowledge-index.test.ts`

**Interfaces:**
- Produces:
  - `embedTexts(texts: readonly string[]): Effect.Effect<readonly Float32Array[], EmbeddingUnavailableError>` (interface injetável para testes com fake determinístico)
  - `indexSource(sourceId: string): Effect.Effect<{ added: number; updated: number; removed: number; embeddingMode: "hybrid" | "fts-only" }>`
  - `searchKnowledge(input: { agentId: string; query: string; limit: number }): Effect.Effect<{ mode: "hybrid" | "fts-only"; hits: readonly KnowledgeHit[] }>`

- [ ] **Step 1: Escrever testes TDD com fake embedder e cenário de indisponibilidade**
  - `test("ranks semantic and lexical matches via Reciprocal Rank Fusion")`
  - `test("falls back gracefully to fts-only when embedding host is unavailable")` *(Review Focus #4)*
  - `test("skips unchanged files based on sha256 and removes deleted files")`
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar host ONNX isolado, indexador RRF, tool, IPC e Team API**
- [ ] **Step 4: Rodar testes + lint + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/local-knowledge-index.test.ts src/main/ipc-channel-coverage.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/embedding-host-protocol.ts src/main/embedding-host.ts src/main/embedding-host-process.ts src/backend/local-knowledge-index.ts src/backend/agent/tool-catalog.ts src/backend/agent/openbot-tool-router.ts src/main/ipc/local-rag-handlers.ts src/main/team-api/route-local-rag.ts src/main/team-api/dependencies.ts src/main/index.ts src/preload/index.ts src/renderer/src/preview/mock-openbot.ts src/backend/local-knowledge-index.test.ts
git commit -m "feat(rag): add isolated ONNX embedding host and hybrid RRF knowledge index"
```

---

### Task 5: Sincronização Bidirecional com `MEMORY.md`

**Files:**
- Create: `src/backend/markdown-memory-sync.ts`
- Modify: `src/backend/agent/agent-memories.ts` (hook opcional para espelhar gravações em `~/OpenBot/Agents/<id>/MEMORY.md`)
- Test: `src/backend/markdown-memory-sync.test.ts`

**Interfaces:**
- Consumes: `AgentMemoryStore` (`src/backend/agent-memory-store.ts`), `MemoryStore` (`src/backend/memory-store.ts`).
- Produces:
  - `exportMemoriesToMarkdown(agentId: string): Effect.Effect<{ path: string; count: number; sha256: string }>` (seções `## <memoryId>` com metadados HTML comment `<!-- openbot:updatedAt=... -->`)
  - `importMarkdownChanges(agentId: string): Effect.Effect<{ created: number; updated: number; conflicts: readonly MemorySyncConflict[] }>`

- [ ] **Step 1: Escrever testes TDD (round-trip, edição externa limpa e conflito simultâneo)** *(Review Focus #3)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar `markdown-memory-sync.ts` e integração opt-in em `agent-memories.ts`**
- [ ] **Step 4: Rodar testes + lint**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/markdown-memory-sync.test.ts && biome check --config-path=biome.full.json src/backend/markdown-memory-sync.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/backend/markdown-memory-sync.ts src/backend/agent/agent-memories.ts src/backend/markdown-memory-sync.test.ts
git commit -m "feat(memory): add bidirectional MEMORY.md sync with conflict detection"
```

---

## Parte C — M6: Branching Nativo de Sessões + Suíte de Evals e Replay

### Task 6: Finalizar Fork Nativo Claude/Codex sobre `0048-agent-thread-branch.ts`

**Files:**
- Modify: `src/backend/claude-client.ts` (expor método `forkThreadAtMessage` reaproveitando `forkSession` já importado na linha 14)
- Modify: `src/backend/app-server-client.ts` (expor método `forkThreadAtTurn` usando `"thread/fork"` já listado na linha 159)
- Modify: `src/backend/agent-threads/agent-thread-store.ts` (garantir consulta de árvore pai → filhos)
- Modify: `packages/ui/src/features/conversation/` (visualização em árvore de branches e indicador "native fork" vs. "transcript handoff")
- Test: `src/backend/agent-threads/native-branch-fork.test.ts`

**Interfaces:**
- Consumes: colunas `branch_source_thread_id`, `branch_source_message_id`, `branch_through_message_id` (`0048-agent-thread-branch.ts`) e `agent-thread-branches-v1.ts`.
- Produces: criação de branch tenta fork nativo primeiro quando o provedor suportar (`claude`/`codex`) e cai automaticamente em *transcript handoff* quando a sessão nativa estiver ausente ou expirada.

- [ ] **Step 1: Escrever teste de fork nativo + fallback limpo quando sessão expira** *(Review Focus #5)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar `forkThreadAtMessage`, `forkThreadAtTurn` e visualização em árvore na UI**
- [ ] **Step 4: Rodar testes e typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent-threads/native-branch-fork.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/backend/claude-client.ts src/backend/app-server-client.ts src/backend/agent-threads/agent-thread-store.ts packages/ui/src/features/conversation/ src/backend/agent-threads/native-branch-fork.test.ts
git commit -m "feat(branching): wire native Claude and Codex session forks with handoff fallback"
```

---

### Task 7: Contratos, Migração `0091` e Runner de Agent Evals & Replay

**Files:**
- Create: `packages/contracts/src/ipc-agent-evals.ts`
- Create: `packages/contracts/src/team-protocol/agent-evals-v1.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (grupo `agentEvals`)
- Create: `src/backend/migrations/0091-agent-evals.ts`
- Modify: `src/backend/migrations/registry.ts` (anexar `migration0091`)
- Create: `src/backend/agent/eval-store.ts`
- Create: `src/backend/agent/eval-runner.ts`
- Create: `src/main/ipc/eval-handlers.ts`, `src/main/team-api/route-agent-evals.ts`
- Modify: `src/main/team-api/dependencies.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/preview/mock-openbot.ts`
- Create: `src/renderer/src/features/agents/AgentEvalsPanel.tsx`
- Test: `src/backend/agent/eval-runner.test.ts`

**Interfaces:**
- Produces:
  - Tabelas: `eval_suites`, `eval_cases` (prompt, fixtures JSON, asserções: `contains`, `regex`, `jsonSchema`, `expectedToolCalls`, `forbiddenToolCalls`, `llmJudgePrompt` opcional), `eval_runs` (suiteId, candidateProvider, candidateModel, promptVersionHash, totalCostUsd), `eval_results`.
  - `runEvalSuite(input: { suiteId: string; candidates: readonly EvalCandidate[] }): Effect.Effect<EvalComparisonReport, EvalError>` (com comparação lado a lado de taxa de acerto, latência e custo USD via `usage-pricing.ts`).
  - Capability Team API: `agent-evals-v1`.

- [ ] **Step 1: Escrever teste da migração `0091` e do runner determinístico com fake provider**
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar contratos, migração, store, runner, IPC, Team API e `AgentEvalsPanel.tsx`**
- [ ] **Step 4: Verificar testes, paridade de schema, IPC coverage e typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent/eval-runner.test.ts src/backend/openbot-database-schema-parity.test.ts src/main/ipc-channel-coverage.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-agent-evals.ts packages/contracts/src/team-protocol/agent-evals-v1.ts packages/contracts/src/ipc-endpoints.ts src/backend/migrations/0091-agent-evals.ts src/backend/migrations/registry.ts src/backend/agent/eval-store.ts src/backend/agent/eval-runner.ts src/main/ipc/eval-handlers.ts src/main/team-api/route-agent-evals.ts src/main/team-api/dependencies.ts src/main/index.ts src/preload/index.ts src/renderer/src/preview/mock-openbot.ts src/renderer/src/features/agents/AgentEvalsPanel.tsx src/backend/agent/eval-runner.test.ts
git commit -m "feat(evals): add agent eval suites, replay runner, and side-by-side reports"
```
