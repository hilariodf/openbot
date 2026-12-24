# Fase 4: Modularização, Workflows Programáveis, OTLP, Performance e Distribuição (M8–M10)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduzir o custo de manutenção e memória do OpenBot via Feature Packs opcionais (M8), elevar workflows com nós `code` sandboxed em QuickJS + modo `dryRun` (`#17726`) e observabilidade aberta OTLP + nomes reais de ferramentas (`#3560`) (M9), e entregar ganhos práticos de UX/performance desktop (`#19713`), ponte opt-in para Chrome pessoal (`#6279`), múltiplas abas no Dashboard (`#23750`) e empacotamento (M10).

**Architecture:** Reaproveita `quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync` já usados em `src/backend/browser-script.ts`, respeita o versionamento de `packages/contracts/src/ipc-workflow-format.ts` (`WORKFLOW_FORMAT`: `5` → `6`), usa `@openbot/logging` para redação obrigatória antes do envio OTLP, e estende `src/backend/dashboard-store.ts` preservando compatibilidade com arquivos v3.

**Tech Stack:** TypeScript 7, Effect 4.2.1, `quickjs-emscripten-core` `0.32.0`, OpenTelemetry OTLP/HTTP JSON, SolidJS 2, Electron 45, `electron-builder`, Biome 2.5.13, Vitest 4.

**Spec:** [Roadmap Mestre M1–M10](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-openbot-enhancements-roadmap.md) (commit base `0b33e0febb1991df2f168a779fc0d65f02e7404e`).

## Global Constraints

- Elevar `WORKFLOW_FORMAT` de `5` para `6` em `packages/contracts/src/ipc-workflow-format.ts`, adicionando regra correspondente em `WORKFLOW_FORMAT_RULES` e fixture em `scripts/workflow-format-e2e.ts`. Novos parâmetros ficam dentro de `node.fields` (nunca em propriedades novas fora de `fields`).
- Todo código executado no nó `code` roda em isolado QuickJS com `MEMORY_LIMIT_BYTES = 32 * 1024 * 1024`, `STACK_LIMIT_BYTES = 1024 * 1024`, timeout via `shouldInterruptAfterDeadline`, **sem** acesso a filesystem, rede, `process` ou Electron.
- O exportador OTLP é estritamente **opt-in**, assíncrono (não pode bloquear o fim do turno se o collector cair) e sempre passa atributos por `redactText`.
- Feature packs desligados não podem causar quebra de `openbot.db` nem apagar dados do usuário (apenas adiam inicialização/desmontam listeners).

## Review Focus

1. **Loop infinito ou explosão de memória em nó `code` (M9):** `while (true) {}` ou alocação massiva no QuickJS deve ser interrompida dentro do deadline configurado (ex.: `5000ms` padrão) e retornar erro tipado do passo sem travar o processo principal.
2. **Efeitos colaterais escapando no modo `dryRun` (M9):** ao executar um workflow com `dryRun: true`, nós `output` (e-mail, Slack, Discord, Telegram, GitHub, webhook) não podem disparar chamadas de rede; devem registrar apenas o payload simulado.
3. **Collector OTLP offline ou vazamento de segredos em spans (M9):** indisponibilidade HTTP 5xx/timeout no endpoint OTLP não pode falhar o turno do agente; spans nunca podem conter chaves cadastradas via `registerSecretValue`.
4. **Regressão de compatibilidade ao desligar um Feature Pack (M8):** se um usuário tiver uma rotina ou agente que referencia `crm` ou `messaging` e desligar o pack, a UI deve mostrar estado "Módulo desativado — reative em Settings" em vez de crashar ou perder registros.
5. **Escopo excessivo na ponte para Chrome pessoal (M10):** o acesso a abas via `apps/browser-extension` deve exigir consentimento explícito por aba/domínio e revogação instantânea, nunca concedendo leitura irrestrita de cookies de todas as abas abertas.

---

## Parte A — M8: Core Enxuto + Feature Packs Opcionais

### Task 1: `FeatureModuleRegistry` e Toggles em Settings

**Files:**
- Create: `packages/contracts/src/feature-packs.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (endpoints em `app` ou novo grupo `featurePacks: "featurePacks"`)
- Create: `src/main/feature-module-registry.ts`
- Modify: `src/main/start.ts` e `src/main/index.ts` (carregar packs `crm`, `near-wallet`, `google-meet`, `remote-desktop`, `local-voice-onnx`, `messaging` via registry com lazy init e teardown limpo)
- Create: `src/renderer/src/features/settings/FeaturePacksPanel.tsx`
- Test: `src/main/feature-module-registry.test.ts`

**Interfaces:**
- Produces:
  - `FEATURE_PACK_IDS = ["crm", "near-wallet", "google-meet", "remote-desktop", "local-voice-onnx", "messaging"] as const`
  - `type FeaturePackId = (typeof FEATURE_PACK_IDS)[number]`
  - `interface FeatureModuleDefinition { id: FeaturePackId; start(): Effect.Effect<void>; stop(): Effect.Effect<void> }`
  - `FeatureModuleRegistry`: `enable(id)`, `disable(id)`, `status(id)`, `list()`.

- [ ] **Step 1: Escrever testes TDD verificando lazy init, teardown idempotente e preservação de estado quando desligado** *(Review Focus #4)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar `feature-packs.ts`, `feature-module-registry.ts`, integração no boot e `FeaturePacksPanel.tsx`**
- [ ] **Step 4: Rodar testes + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/main/feature-module-registry.test.ts && bun run typecheck:contracts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/feature-packs.ts packages/contracts/src/ipc-endpoints.ts src/main/feature-module-registry.ts src/main/start.ts src/main/index.ts src/renderer/src/features/settings/FeaturePacksPanel.tsx src/main/feature-module-registry.test.ts
git commit -m "feat(core): add lazy FeatureModuleRegistry for optional vertical packs"
```

---

## Parte B — M9: Workflows (`code` Sandboxed + `dryRun`), Real Tool Names (`#3560`) e OTLP

### Task 2: Nó `code` (QuickJS) + `dryRun` (`#17726`) + `WORKFLOW_FORMAT = 6`

**Files:**
- Modify: `packages/contracts/src/ipc-workflows.ts` (adicionar `"code"` em `WORKFLOW_NODE_KINDS`)
- Modify: `packages/contracts/src/ipc-workflow-format.ts` (elevar `WORKFLOW_FORMAT = 6` e adicionar regra `WORKFLOW_CODE_NODE_FORMAT = 6` em `WORKFLOW_FORMAT_RULES`)
- Create: `src/backend/workflows/workflow-code-sandbox.ts` (reaproveitando padrão de `src/backend/browser-script.ts` com `quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`)
- Modify: `src/backend/workflows/workflow-walk.ts` e `src/backend/workflows/workflows.ts` (suportar execução de `code` e flag `dryRun?: boolean`)
- Modify: `scripts/workflow-format-e2e.ts` (adicionar fixture com nó `code` no formato 6)
- Test: `src/backend/workflows/workflow-code-sandbox.test.ts`

**Interfaces:**
- Produces:
  - `runWorkflowCode(input: { source: string; inputs: Record<string, unknown>; timeoutMs?: number; memoryLimitBytes?: number }): Effect.Effect<{ value: unknown; logs: readonly string[] }, WorkflowCodeError>`
  - `StartWorkflowRunInput` ganha `dryRun?: boolean` (default `false`).

- [ ] **Step 1: Escrever testes TDD (transformação JSON válida, timeout em `while(true){}`, limite de memória e `dryRun` sem side-effect)** *(Review Focus #1, #2)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar `workflow-code-sandbox.ts`, elevar `WORKFLOW_FORMAT = 6`, atualizar `workflow-walk.ts` / `workflows.ts` e fixture E2E**
- [ ] **Step 4: Rodar testes + lint + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/workflows/workflow-code-sandbox.test.ts && bun run typecheck:contracts && bun run typecheck:node`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-workflows.ts packages/contracts/src/ipc-workflow-format.ts src/backend/workflows/workflow-code-sandbox.ts src/backend/workflows/workflow-walk.ts src/backend/workflows/workflows.ts scripts/workflow-format-e2e.ts src/backend/workflows/workflow-code-sandbox.test.ts
git commit -m "feat(workflows): add sandboxed QuickJS code node, dry-run mode, and format v6"
```

---

### Task 3: Nomes Reais de Ferramentas no Trace (`#3560`) e Exportador OTLP/HTTP

**Files:**
- Modify: `src/backend/agent/turn-traces.ts` (preservar `rawToolName` opt-in para exibição em Trace e Steps)
- Create: `src/backend/agent/otlp-trace-exporter.ts`
- Modify: `src/renderer/src/features/settings/` (seção Observabilidade: toggle "Mostrar nomes reais de ferramentas" + endpoint/headers OTLP criptografados)
- Test: `src/backend/agent/otlp-trace-exporter.test.ts`

**Interfaces:**
- Consumes: `TurnTraces` (`src/backend/agent/turn-traces.ts`), `redactText` (`@openbot/logging`).
- Produces:
  - `exportTurnTraceOtlp(trace: ConversationTurnTrace, config: { endpointUrl: string; headers: Readonly<Record<string, string>>; serviceName?: string }): Effect.Effect<void>` (nunca lança falha para o turno; redige todos os atributos; envia em formato OTLP/HTTP JSON v1).

- [ ] **Step 1: Escrever testes TDD com servidor HTTP local efêmero (redação de segredo, collector 500 não falha o caller, preservação de `rawToolName`)** *(Review Focus #3)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar `otlp-trace-exporter.ts`, ajuste em `turn-traces.ts` e settings UI**
- [ ] **Step 4: Rodar testes + lint + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/agent/otlp-trace-exporter.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/backend/agent/turn-traces.ts src/backend/agent/otlp-trace-exporter.ts src/renderer/src/features/settings/ src/backend/agent/otlp-trace-exporter.test.ts
git commit -m "feat(observability): add raw tool names option and redacted OTLP trace export"
```

---

## Parte C — M10: Performance (`#19713`), Chrome Pessoal (`#6279`), Dashboard Multi-Abas (`#23750`) e Distribuição

### Task 4: Auditoria de Performance Desktop / Renderer (`#19713`)

**Files:**
- Modify: `src/renderer/src/features/conversation/` e `packages/ui/src/features/conversation/` (reduzir re-renders em streaming, suspender animações/shaders com janela oculta/idle, revisar listeners/retainers)
- Modify: `src/renderer/src/window-ambient-motion.tsx` (pausar efetivamente quando `document.hidden` ou sem foco em modo economia)
- Verification: `bun run dev:bench:hotspots` e `bun run dev:memory` (comparar antes/depois em idle e streaming longo)

- [ ] **Step 1: Capturar baseline com `dev:bench:hotspots` e `dev:memory`**
- [ ] **Step 2: Aplicar otimizações focadas (virtualização estrita, batching de deltas, pausa de motion em janela oculta)**
- [ ] **Step 3: Re-executar benchmark e registrar redução de CPU idle e estabilidade de DOM heap**
- [ ] **Step 4: Rodar testes afetados e lint**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/renderer && bun run typecheck:renderer`
Expected: PASS sem regressão.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/window-ambient-motion.tsx src/renderer/src/features/conversation/ packages/ui/src/features/conversation/
git commit -m "perf(renderer): reduce idle CPU and DOM churn during long streaming turns"
```

---

### Task 5: Ponte Opt-In para Chrome Pessoal (`#6279`), Dashboard Multi-Abas (`#23750`) e Empacotamento

**Files:**
- Modify: `apps/browser-extension/` (consentimento por aba/domínio com botão de revogação instantânea e envio via bridge existente)
- Modify: `src/backend/dashboard-store.ts` e `packages/contracts/src/ipc-dashboard.ts` (elevar `STORED_VERSION` de `3` para `4` adicionando `tabs` preservando leitura/upgrade sem perda de arquivos v1–v3)
- Modify: `packages/ui/src/features/dashboard/` (barra de abas do Dashboard)
- Create: `build/homebrew/openbot.rb` (template oficial de Homebrew Cask para macOS `#26499`)
- Modify: `.github/workflows/release.yml` (etapa opcional de assinatura Cosign/GPG para AppImages Linux + nota de roadmap Wayland via `xdg-desktop-portal` + PipeWire em `docs/architecture/computer-use.md`)
- Test: `src/backend/dashboard-store.test.ts` (upgrade v3 → v4 preservando cards existentes)

- [ ] **Step 1: Escrever teste de migração v3 → v4 no `dashboard-store.ts` e teste de escopo de domínio na extensão Chrome** *(Review Focus #5)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar suporte a abas no Dashboard, consentimento por aba/domínio na extensão, template Homebrew Cask e atualização de release/docs**
- [ ] **Step 4: Rodar testes, lint e typecheck de todas as superfícies tocadas**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/backend/dashboard-store.test.ts && bun run typecheck:extension && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/browser-extension/ src/backend/dashboard-store.ts packages/contracts/src/ipc-dashboard.ts packages/ui/src/features/dashboard/ build/homebrew/openbot.rb .github/workflows/release.yml docs/architecture/computer-use.md src/backend/dashboard-store.test.ts
git commit -m "feat(platform): add scoped Chrome bridge, multi-tab dashboard, and packaging upgrades"
```
