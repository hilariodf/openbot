# Fase 1: Governança Granular, Sandboxing, Rollback e FinOps (M1–M3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transformar o modelo de segurança e custos do OpenBot em autonomia verificável: políticas granulares por categoria/ação com quarentena MCP (M1), sandboxing real cross-platform + snapshots pré-turno com "Desfazer turno" (M2), e FinOps completo com budgets com auto-pause, previsão de cota/backup proativo e auto-routing por complexidade (M3).

**Architecture:** As regras de política e orçamento são avaliadas antes da execução em `src/backend/agent/`, persistidas via migrações sequenciais (`0088` e `0089`) no `openbot.db`, e expostas de forma idêntica para o renderer local (via `IPC_ENDPOINTS`) e para *Joined servers* (via `src/main/team-api/` e capabilities opcionais `action-policy-v1`, `turn-rollback-v1`, `finops-budgets-v1`).

**Tech Stack:** TypeScript 7, Effect 4.2.1 (`Effect.fn`, `Effect.gen`, `Context.Service`, `Schema.TaggedError`), `node:sqlite`, `node:crypto` (SHA-256), SolidJS 2, Biome 2.5.13 (`biome.full.json`), Vitest 4.

**Spec:** [Roadmap Mestre M1–M10](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-openbot-enhancements-roadmap.md) (commit base `0b33e0febb1991df2f168a779fc0d65f02e7404e`).

## Global Constraints

- Respeitar direção de imports (`renderer -> @openbot/contracts <- preload <- main -> backend`), pureza de `@openbot/contracts` (sem `node:*`, Electron, SolidJS) e regras GritQL de `biome.json` (incluindo `no-module-mocking`: usar DI e fakes reais).
- Última migração em `HEAD` é `0087-agent-routine-end-time.ts`. Esta fase adiciona `0088` e `0089` no final de `src/backend/migrations/registry.ts` e preserva paridade com `src/backend/openbot-database-schema-parity.test.ts` e `src/backend/released-schema-upgrade-migration.test.ts`.
- Todo novo canal IPC deve ser adicionado em `packages/contracts/src/ipc-endpoints.ts` (`IPC_ENDPOINTS` + `IPC_GROUP_PATHS`), `src/main/ipc/*`, `src/main/index.ts` (`registerIpcGroups`), `src/preload/index.ts` (`bridgeGroup`) e `src/renderer/src/preview/mock-openbot.ts`.
- Toda ação remota deve respeitar a capability opcional do host (esconder UI enquanto o host não anunciar a capability).
- Nunca usar `console.*`; usar `createOpenBotLogger` de `@openbot/logging` com redação de segredos.

## Review Focus

1. **Mutação silenciosa de tool MCP já aprovada:** ao reconectar, um servidor MCP altera `description` ou `inputSchema`; o hash canônico diverge e a tool deve voltar para `quarantined`, bloqueando execução automática.
2. **Precedência de regras em conflito:** uma regra `deny` no escopo `server` deve vencer qualquer `allow` no escopo `agent`, e `ask` no escopo `agent` deve vencer `allow` no escopo `server` (`deny > ask > allow` no mesmo nível; `server deny` é piso de segurança intransponível).
3. **Rollback sobre arquivo modificado manualmente após o turno:** se o hash atual do arquivo no disco difere do `afterHash` registrado pelo snapshot do turno, `rollbackTurn` deve recusar sobrescrita silenciosa e retornar status `conflict` listando os caminhos afetados.
4. **Auto-pause de orçamento no meio de execução:** atingir 100% do limite durante um turno em andamento não pode truncar gravações SQLite nem deixar locks; bloqueia o próximo turno/chamada de modelo após encerrar o passo corrente com aviso claro e permite override manual com expiração.
5. **Confinamento indisponível em Linux/Docker (`#9746`):** quando `bwrap`/namespaces não estiverem disponíveis no host, o modo `Workspace only` deve reportar explicitamente a indisponibilidade real (capability/diagnóstico claro) em vez de executar desprotegido fingindo estar sandboxed.

---

## Parte A — M1: Motor de Políticas Granulares por Ação + Quarentena MCP

### Task 1: Contratos e Migração `0088` de Políticas e Quarentena MCP

**Files:**
- Create: `packages/contracts/src/ipc-action-policy.ts`
- Create: `packages/contracts/src/team-protocol/action-policy-v1.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (adicionar grupo `actionPolicy` em `IPC_ENDPOINTS` e `IPC_GROUP_PATHS`)
- Create: `src/backend/migrations/0088-action-policies-and-mcp-quarantine.ts`
- Modify: `src/backend/migrations/registry.ts` (anexar `migration0088` após `migration0087`)
- Test: `src/backend/action-policy-migration.test.ts`

**Interfaces:**
- Produces:
  - `ACTION_CATEGORIES = ["read", "workspace_write", "external_write", "shell_destructive", "network_egress", "messaging_send", "payment_action", "mcp_tool"] as const`
  - `type ActionCategory = (typeof ACTION_CATEGORIES)[number]`
  - `type ActionDecision = "allow" | "ask" | "deny"`
  - `type ActionPolicyScope = "server" | "agent"`
  - `interface ActionPolicyRule { id: string; scope: ActionPolicyScope; targetId: string | null; category: ActionCategory; pattern: string | null; decision: ActionDecision; requireReviewStage: boolean; updatedAt: string }`
  - `interface McpToolApproval { serverId: string; toolName: string; schemaHash: string; status: "quarantined" | "approved" | "denied"; reviewedBy: string | null; updatedAt: string }`
  - `ACTION_POLICY_CAPABILITY = "action-policy-v1"`
  - `ACTION_POLICY_ROUTES = { list: "/v1/action-policy", upsertRule: "/v1/action-policy/rules", deleteRule: "/v1/action-policy/rules/delete", reviewMcpTool: "/v1/action-policy/mcp-tools/review" } as const`

- [ ] **Step 1: Escrever teste de falha para migração `0088` e schema parity**

Criar `src/backend/action-policy-migration.test.ts` validando criação das tabelas `action_policy_rules` e `mcp_tool_approvals` com constraints `CHECK (decision IN ('allow','ask','deny'))`, `CHECK (status IN ('quarantined','approved','denied'))` e índice único `(server_id, tool_name)`.

- [ ] **Step 2: Rodar teste para confirmar falha**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/action-policy-migration.test.ts`
Expected: FAIL (migração `0088` ausente).

- [ ] **Step 3: Criar contratos puros e migração `0088`**

Implementar `packages/contracts/src/ipc-action-policy.ts` (decoders e tipos), `packages/contracts/src/team-protocol/action-policy-v1.ts` (codecs seguindo `admin-wire.ts`), registrar `actionPolicy` em `ipc-endpoints.ts` e criar `0088-action-policies-and-mcp-quarantine.ts` no mesmo padrão de `0087-agent-routine-end-time.ts`.

- [ ] **Step 4: Verificar migração, paridade de schema e contratos**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/action-policy-migration.test.ts src/backend/openbot-database-schema-parity.test.ts src/backend/released-schema-upgrade-migration.test.ts && bun run typecheck:contracts`
Expected: PASS em todos.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-action-policy.ts packages/contracts/src/team-protocol/action-policy-v1.ts packages/contracts/src/ipc-endpoints.ts src/backend/migrations/0088-action-policies-and-mcp-quarantine.ts src/backend/migrations/registry.ts src/backend/action-policy-migration.test.ts
git commit -m "feat(policy): add action policy contracts and migration 0088"
```

---

### Task 2: Store e Motor Effect 4 (`action-policy-engine.ts`) + Integração com `attention-registry.ts` e `mcp-server-store.ts`

**Files:**
- Create: `src/backend/action-policy-store.ts`
- Create: `src/backend/agent/action-policy-engine.ts`
- Modify: `src/backend/agent/approval-automation.ts` (estender `shouldAutoApprove` para aceitar avaliação opcional de política granular sem quebrar callers legados)
- Modify: `src/backend/agent/attention-registry.ts` (interceptar aprovações de comandos/MCP/pagamentos/envios)
- Modify: `src/backend/mcp-server-store.ts` (invocar `reconcileMcpToolCatalog` ao sincronizar catálogo de tools MCP)
- Test: `src/backend/agent/action-policy-engine.test.ts`

**Interfaces:**
- Consumes: tipos de `packages/contracts/src/ipc-action-policy.ts`, `OpenBotDatabase`.
- Produces:
  - `canonicalToolSchemaHash(tool: { name: string; description?: string; inputSchema?: unknown }): string` (JSON ordenado + SHA-256 hex)
  - `evaluateAction(input: { agentId: string; category: ActionCategory; subject: string; mcpServerId?: string; mcpToolName?: string; mcpSchemaHash?: string }): Effect.Effect<{ decision: ActionDecision; reason: string; requireReviewStage: boolean; quarantined: boolean }>`
  - `reconcileMcpToolCatalog(serverId: string, tools: readonly { name: string; description?: string; inputSchema?: unknown }[]): Effect.Effect<{ newlyQuarantined: string[]; schemaChanged: string[]; unchanged: string[] }>`
  - `reviewQuarantinedTool(input: { serverId: string; toolName: string; schemaHash: string; decision: "approved" | "denied"; reviewedBy: string }): Effect.Effect<McpToolApproval, ActionPolicyError>`

- [ ] **Step 1: Escrever testes TDD cobrindo precedência, MCP rug-pull e `requireReviewStage`**

Em `src/backend/agent/action-policy-engine.test.ts`:
- `test("server deny overrides agent allow")`
- `test("ask beats allow at same scope")`
- `test("newly discovered mcp tool defaults to quarantined and returns ask")`
- `test("schema hash mutation re-quarantines previously approved mcp tool")` *(Review Focus #1)*
- `test("review fails when schemaHash changed since UI opened review card")`

- [ ] **Step 2: Rodar teste e confirmar falha**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent/action-policy-engine.test.ts`
Expected: FAIL (módulo ausente).

- [ ] **Step 3: Implementar store, motor Effect 4 e hooks em `attention-registry.ts` e `mcp-server-store.ts`**

Classificar comandos shell destrutivos (ex.: `rm -rf`, `git push --force`, `DROP TABLE`, `chmod -R 777`) em `shell_destructive`, manter compatibilidade total com `openbot-approval-automation-v3.json` (se não houver regra específica, cai no comportamento atual do agente) e forçar `ask` para qualquer tool em estado `quarantined`.

- [ ] **Step 4: Rodar testes + lint**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent/action-policy-engine.test.ts && biome check --config-path=biome.full.json src/backend/action-policy-store.ts src/backend/agent/action-policy-engine.ts src/backend/agent/approval-automation.ts`
Expected: PASS e zero erros Biome.

- [ ] **Step 5: Commit**

```bash
git add src/backend/action-policy-store.ts src/backend/agent/action-policy-engine.ts src/backend/agent/approval-automation.ts src/backend/agent/attention-registry.ts src/backend/mcp-server-store.ts src/backend/agent/action-policy-engine.test.ts
git commit -m "feat(policy): implement granular action policy engine and MCP quarantine"
```

---

### Task 3: IPC, Team API, Preload, Mock e UI de Políticas + Banner de Quarentena MCP

**Files:**
- Create: `src/main/ipc/action-policy-handlers.ts`
- Create: `src/main/team-api/route-action-policy.ts`
- Modify: `src/main/team-api/dependencies.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/preview/mock-openbot.ts`
- Create: `packages/ui/src/features/settings/ActionPolicyPanel.tsx`
- Modify: `src/renderer/src/features/settings/` (exibir painel gated em capability `action-policy-v1` para servidores remotos)
- Test: `src/main/team-api/route-action-policy.test.ts`

**Interfaces:**
- Consumes: `ActionPolicyEngine` da Task 2, `ACTION_POLICY_ROUTES` da Task 1.
- Produces: grupo IPC `actionPolicy` (`list`, `upsertRule`, `deleteRule`, `reviewMcpTool`) e rotas Team API homônimas protegidas por role `owner`/`admin`.

- [ ] **Step 1: Escrever teste da rota Team API (`owner`/`admin` permitido, `member` recebe 403)**
- [ ] **Step 2: Rodar teste para confirmar falha**
- [ ] **Step 3: Implementar handlers IPC, rota Team API, decoders no preload, mock e `ActionPolicyPanel.tsx`**
- [ ] **Step 4: Verificar typecheck, coverage IPC e teste de rota**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/main/team-api/route-action-policy.test.ts src/main/ipc-channel-coverage.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/ipc/action-policy-handlers.ts src/main/team-api/route-action-policy.ts src/main/team-api/dependencies.ts src/main/index.ts src/preload/index.ts src/renderer/src/preview/mock-openbot.ts packages/ui/src/features/settings/ActionPolicyPanel.tsx src/main/team-api/route-action-policy.test.ts
git commit -m "feat(policy): wire action policy IPC, Team API, and settings UI"
```

---

## Parte B — M2: Sandboxing Real Cross-Platform + Snapshots e Rollback de Turno

### Task 4: Detecção Real de Confinamento Cross-Platform (`#9746`)

**Files:**
- Modify: `src/backend/process-confinement.ts`
- Modify: `src/backend/agent/workspace-sandbox.ts`
- Create: `src/backend/sandbox-capability.ts`
- Test: `src/backend/sandbox-capability.test.ts`

**Interfaces:**
- Produces:
  - `type SandboxBackend = "macos-sandbox-exec" | "linux-bwrap" | "linux-landlock" | "windows-appcontainer" | "none"`
  - `probeSandboxCapability(): Effect.Effect<{ backend: SandboxBackend; available: boolean; reason: string | null }>`
  - Garantir que `Workspace only` em Linux/Docker sem user namespaces ou `bwrap` funcional **não** silencie o erro: retorna diagnóstico estruturado e impede execução sem aviso explícito.

- [ ] **Step 1: Escrever teste de detecção para macOS, Linux com `bwrap` bloqueado (Docker) e Linux funcional** *(Review Focus #5)*
- [ ] **Step 2: Rodar teste e confirmar falha**
- [ ] **Step 3: Implementar `probeSandboxCapability` e integrar em `process-confinement.ts` / `workspace-sandbox.ts`**
- [ ] **Step 4: Verificar teste e typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/sandbox-capability.test.ts && bun run typecheck:node`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/backend/sandbox-capability.ts src/backend/process-confinement.ts src/backend/agent/workspace-sandbox.ts src/backend/sandbox-capability.test.ts
git commit -m "fix(sandbox): probe real confinement capability across platforms"
```

---

### Task 5: Serviço de Snapshots Pré-Turno e "Desfazer Turno"

**Files:**
- Create: `packages/contracts/src/ipc-turn-snapshots.ts`
- Create: `packages/contracts/src/team-protocol/turn-rollback-v1.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (grupo `turnSnapshots`)
- Create: `src/backend/agent/turn-snapshot-service.ts`
- Modify: `src/backend/agent/turn-lifecycle.ts` (chamar `capturePreTurn` antes do turno e `finalizeTurnSnapshot` no fim, usando caminhos de `src/backend/agent/thread-file-history.ts`)
- Create: `src/main/ipc/turn-snapshot-handlers.ts`, `src/main/team-api/route-turn-rollback.ts`
- Modify: `src/main/team-api/dependencies.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/preview/mock-openbot.ts`
- Create: `packages/ui/src/features/conversation/TurnRollbackDialog.tsx`
- Test: `src/backend/agent/turn-snapshot-service.test.ts`

**Interfaces:**
- Consumes: `workspaceWritableRoots` (`workspace-sandbox.ts`), `fileChangePaths` (`thread-file-history.ts`).
- Produces:
  - Armazenamento fora do `openbot.db`: `~/OpenBot/Shared/Snapshots/<agent-id>/<turn-id>/` com `manifest.json` (hashes `beforeHash` / `afterHash` por arquivo, limite padrão 500 MB ou 30 turnos com expurgo LRU).
  - `capturePreTurn(input: { agentId: string; threadId: string; turnId: string; roots: readonly string[] }): Effect.Effect<{ snapshotId: string }>`
  - `diffTurnSnapshot(snapshotId: string): Effect.Effect<TurnSnapshotDiff>`
  - `rollbackTurn(input: { snapshotId: string; paths?: readonly string[]; force?: boolean }): Effect.Effect<TurnRollbackResult, TurnSnapshotError>`
  - `pruneSnapshots(options: { maxBytes: number; maxTurnsPerAgent: number }): Effect.Effect<{ removedCount: number; freedBytes: number }>`
  - Capability Team API: `turn-rollback-v1`.

- [ ] **Step 1: Escrever testes TDD em temp dir real (sem mocks)**
  - `test("captures modified and deleted files and restores exact bytes on rollback")`
  - `test("removes files created exclusively during the turn")`
  - `test("refuses rollback with conflict when file was edited after the turn unless force=true")` *(Review Focus #3)*
  - `test("rejects symlinks escaping workspace writable roots")`
  - `test("prunes oldest snapshots when exceeding maxBytes")`
- [ ] **Step 2: Rodar teste e confirmar falha**
- [ ] **Step 3: Implementar serviço, contratos, IPC, Team API, UI (`TurnRollbackDialog.tsx`)**
- [ ] **Step 4: Rodar testes, coverage IPC e typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent/turn-snapshot-service.test.ts src/main/ipc-channel-coverage.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-turn-snapshots.ts packages/contracts/src/team-protocol/turn-rollback-v1.ts packages/contracts/src/ipc-endpoints.ts src/backend/agent/turn-snapshot-service.ts src/backend/agent/turn-lifecycle.ts src/main/ipc/turn-snapshot-handlers.ts src/main/team-api/route-turn-rollback.ts src/main/team-api/dependencies.ts src/main/index.ts src/preload/index.ts src/renderer/src/preview/mock-openbot.ts packages/ui/src/features/conversation/TurnRollbackDialog.tsx src/backend/agent/turn-snapshot-service.test.ts
git commit -m "feat(rollback): add pre-turn workspace snapshots and undo-turn flow"
```

---

## Parte C — M3: FinOps, Previsão de Cota (`#9406`) e Auto-Routing (`#5143`)

### Task 6: Contratos e Migração `0089` de Orçamentos e Roteamento

**Files:**
- Create: `packages/contracts/src/ipc-finops.ts`
- Create: `packages/contracts/src/team-protocol/finops-budgets-v1.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (grupo `finops`)
- Create: `src/backend/migrations/0089-budgets-and-routing.ts`
- Modify: `src/backend/migrations/registry.ts` (anexar `migration0089`)
- Test: `src/backend/budgets-migration.test.ts`

**Interfaces:**
- Produces:
  - Tabelas SQLite: `budget_policies` (`id`, `scope` IN `'server'|'agent'|'channel'|'routine'`, `target_id`, `period` IN `'daily'|'monthly'`, `max_usd`, `max_tokens`, `warn_ratio` default `0.8`, `hard_stop` integer, `override_until` TEXT), `budget_alerts`, `routing_policies` (`agent_id` PK, `mode` IN `'fixed'|'auto'`, `light_provider`, `light_model`, `heavy_provider`, `heavy_model`, `proactive_backup_threshold_ratio`).
  - Capability Team API: `finops-budgets-v1`.

- [ ] **Step 1: Escrever teste da migração `0089`**
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Criar contratos `ipc-finops.ts`, `finops-budgets-v1.ts` e migração `0089`**
- [ ] **Step 4: Validar migração e paridade de schema**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/budgets-migration.test.ts src/backend/openbot-database-schema-parity.test.ts && bun run typecheck:contracts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-finops.ts packages/contracts/src/team-protocol/finops-budgets-v1.ts packages/contracts/src/ipc-endpoints.ts src/backend/migrations/0089-budgets-and-routing.ts src/backend/migrations/registry.ts src/backend/budgets-migration.test.ts
git commit -m "feat(finops): add budget and routing contracts and migration 0089"
```

---

### Task 7: Budget Enforcement, Quota Forecast (`#9406`) e Task Model Router (`#5143`)

**Files:**
- Create: `src/backend/agent/budget-enforcement.ts`
- Create: `src/backend/agent/quota-forecast.ts`
- Create: `src/backend/agent/task-model-router.ts`
- Modify: `src/backend/agent/usage-collection.ts`, `src/backend/agent/usage-limit-gate.ts`, `src/backend/agent/model-choice.ts`
- Create: `src/main/ipc/finops-handlers.ts`, `src/main/team-api/route-finops.ts`
- Modify: `src/main/team-api/dependencies.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/preview/mock-openbot.ts`
- Modify: `src/renderer/src/features/usage/` (painel de Orçamentos, alertas 80%/100% e forecast de cota)
- Test: `src/backend/agent/finops-engine.test.ts`

**Interfaces:**
- Consumes: `usage-pricing.ts`, `usage-collection.ts`, `usage-limit-gate.ts`, `agent-backup-models-v1.ts`.
- Produces:
  - `checkBudgetBeforeTurn(input: { agentId: string; channelId?: string; routineId?: string }): Effect.Effect<{ allowed: boolean; warnings: BudgetWarning[]; blockedBy?: BudgetPolicy }>`
  - `forecastQuotaExhaustion(samples: readonly QuotaSample[]): { remainingRatio: number; burnRatePerHour: number; estimatedMinutesLeft: number | null; shouldSwitchToBackup: boolean }`
  - `routeModelForTask(input: { agentId: string; taskKind: "routine_check" | "summary" | "proactive" | "chat" | "code_multifile" | "deep_reasoning"; promptLength: number; availableModels: readonly AgentModelOption[] }): { provider: AgentProvider; model: string; reason: string }`

- [ ] **Step 1: Escrever testes unitários para os 3 módulos**
  - `test("emits warning at 80% and blocks next turn at 100% without interrupting active turn")` *(Review Focus #4)*
  - `test("temporary override allows turns until overrideUntil timestamp expires")`
  - `test("switches proactively to backup model from agent-backup-models-v1 when forecast <= threshold")`
  - `test("routes routine_check and summary to lightModel/local Ollama when mode is auto")`
  - `test("respects fixed mode and never reroutes")`
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar os 3 módulos, hooks no ciclo de uso, IPC, Team API e UI em `src/renderer/src/features/usage/`**
- [ ] **Step 4: Rodar testes, lint e typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent/finops-engine.test.ts src/main/ipc-channel-coverage.test.ts && biome check --config-path=biome.full.json src/backend/agent/budget-enforcement.ts src/backend/agent/quota-forecast.ts src/backend/agent/task-model-router.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/backend/agent/budget-enforcement.ts src/backend/agent/quota-forecast.ts src/backend/agent/task-model-router.ts src/backend/agent/usage-collection.ts src/backend/agent/usage-limit-gate.ts src/backend/agent/model-choice.ts src/main/ipc/finops-handlers.ts src/main/team-api/route-finops.ts src/main/team-api/dependencies.ts src/main/index.ts src/preload/index.ts src/renderer/src/preview/mock-openbot.ts src/renderer/src/features/usage/ src/backend/agent/finops-engine.test.ts
git commit -m "feat(finops): add budget hard-stops, quota forecasting, and auto model routing"
```
