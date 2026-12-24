# OpenBot Enhancements Master Roadmap (M1–M10)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement each phase plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Evoluir o OpenBot (`openbot-hub/openbot`) com 10 melhorias estruturais (M1–M10) organizadas em 4 fases independentes que consolidam segurança zero-trust com rollback, FinOps inteligente, fluxo de engenharia com `git worktree`/diff review, RAG híbrido local, evals, independência local/malha multi-host, modularização e workflows programáveis.

**Architecture:** As melhorias estendem diretamente as fronteiras já estabelecidas no monorepo Bun (`@openbot/contracts` puro → `preload` → `main` + `team-api` → `backend` com Effect 4 e SQLite WAL), mantendo paridade obrigatória entre execução local e *Joined servers* via capabilities opcionais na Team API (`*-v1.ts`), sem quebrar clientes no *support window*.

**Tech Stack:** Bun `1.4.2` (catálogo workspace), Node.js `>=24.0.0`, TypeScript `7.0.2`, Electron `45.8.1`, SolidJS `2.0.3`, Effect `4.2.1`, SQLite (`node:sqlite` `DatabaseSync` + FTS5), `quickjs-emscripten-core` `0.32.0`, Biome `2.5.13` (com `biome.full.json` e regras GritQL anti-slop), Vitest `4.1.12`.

**Spec:** Estudo competitivo e análise técnica do repositório no commit base `0b33e0febb1991df2f168a779fc0d65f02e7404e` (`main`, 2026-12-24 01:50:24 UTC — *"Keep a long pasted memory and show its length (#21909)"*).

---

## Nota de Governança, Licença e Estado do Ambiente

- **Licença:** O código de `openbot-hub/openbot` após a versão `0.1.11` utiliza a **`PolyForm Noncommercial License 1.0.0`**. Uso pessoal, pesquisa, estudo e experimentação sem aplicação comercial são permitidos. Qualquer distribuição ou uso comercial exige licença direta da **Synthetify Labs sp. z o.o.** (`licenses@openbot.run`).
- **Contribuições upstream:** Caso as alterações sejam enviadas por PR ao repositório oficial, o autor externo precisa assinar o `CLA.md`, respeitar o fluxo de issues aprovadas (`CONTRIBUTING.md` / `contribution-policy.yml`) e evitar alterar `main` diretamente.
- **Estado real da VM de desenvolvimento (verificado em 2026-12-23):**
  - Checkout: `/home/antigravity/openbot` (`--depth=1`, branch `main`, HEAD `0b33e0febb1991df2f168a779fc0d65f02e7404e`).
  - Node.js instalado na VM: `v22.23.5` (**abaixo** do requisito `engines.node >= 24.0.0` em `package.json`).
  - Bun instalado na VM: `1.2.14` em `/usr/local/bun/bin/bun` (**abaixo** de `packageManager: "bun@1.4.2"` em `package.json`).
  - `node_modules` ainda **não** foi instalado nesta etapa de planejamento.
- **Preparação obrigatória antes de iniciar a Fase 1 (execução futura):**
  ```bash
  # Instalar Node >= 24 (ex.: via nvm/fnm ou pacote oficial) e atualizar Bun para 1.4.2
  curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.2"
  # Validar versões
  bun --version   # esperado: 1.4.2
  node -v         # esperado: >= v24.0.0
  # Instalar dependências travadas pelo lockfile
  bun install --frozen-lockfile
  ```

---

## Os 4 Diferenciais Estratégicos

1. **Autonomia Segura com Rollback Instantâneo (M1 + M2):** sair do dilema binário *Full access* vs. *Ask first*. Combinar políticas granulares por ação, quarentena automática de novas ferramentas MCP (proteção contra *rug-pull*), sandboxing cross-platform verificável e **snapshots pré-turno com "Desfazer turno"**.
2. **FinOps Inteligente de Assinaturas + Modelos Locais (M3):** somar a maior vantagem atual do OpenBot (reuso de assinaturas ChatGPT/Claude/Gemini/Copilot/etc.) a tetos de orçamento com *auto-pause*, previsão de esgotamento de cota com failover proativo (`#9406`) e roteamento automático por complexidade (`#5143`).
3. **Unificação Real de Código + Operações (M4 + M5 + M6 + M9):** fechar a lacuna frente a Orca/Conductor/Paseo (com `git worktree` automático e Diff Review inline), frente a AnythingLLM/OpenClaw (com RAG vetorial/híbrido local em ONNX + memória espelhada em `MEMORY.md`) e frente a ferramentas de LLMOps (branching nativo Claude/Codex, suíte de Evals e exportação OTLP).
4. **Um Time, Várias Máquinas & Independência Local (M7 + M8 + M10):** oferecer modo 100% local zero-account (`#24676`), pareamento direto via LAN/Tailscale com chaves P-256 existentes, federação cross-server (`#3286`, `#31177`, `#2569`) e um núcleo modular enxuto com feature packs opcionais.

---

## Global Constraints

Estas regras valem implicitamente para **todas** as tarefas dos 4 planos de fase (extraídas de `AGENTS.md`, `packages/contracts/AGENTS.md`, `src/main/ipc/AGENTS.md`, `biome.json` e `biome.full.json`):

1. **Direção estrita de dependências:** `renderer -> @openbot/contracts <- preload <- main -> backend`. É proibido importar `src/main`, `src/backend` ou `src/preload` dentro de `src/renderer` ou `packages/ui`, e proibido importar `renderer` em `main`/`backend`/`preload`.
2. **Pureza de contratos e team-client:** `packages/contracts/src/**/*.ts` e `packages/team-client/src/**/*.ts` (exceto `*.test.ts`) não podem importar módulos `node:*`, `electron`, `solid-js`, `@solidjs/*`, `cloudflare:*`, SDKs de provedores ou código de `src/` e `apps/`.
3. **Anti-slop e lint (`biome.json` + `biome.full.json`):** manter `@biomejs/biome` em `2.5.x`. Regras ativas: `noExplicitAny`, `noNonNullAssertion`, `noConsole` (em `src`, `scripts`, `packages`), `noImportCycles` (em `biome.full.json`), `noFloatingPromises`, `noMisleadingReturnType`, `noUnsafeTypeAssertion`, e as 7 regras GritQL carregadas em `biome.json` (`no-known-value-widening`, `no-module-mocking`, `no-object-parameters`, `no-reflect-escapes`, `no-unknown-returns`, `no-unknown-type-aliases`, `no-unsafe-dictionary-type`).
4. **Testes sem mock de módulo:** devido a `no-module-mocking.grit`, não usar `vi.mock`/`vi.doMock` (exceto `node:*`, `electron` e `electron-updater`). Injetar interfaces reais, camadas Effect ou fakes fiéis.
5. **Effect 4.2.1:** usar apenas APIs v4 (`Effect.fn`, `Effect.gen`, `Context.Service`, `Schema.TaggedError`, `Layer`). Sem aliases de compatibilidade v3.
6. **One channel list, two mirrors (`IPC_ENDPOINTS`):** todo novo endpoint IPC exige atualização coordenada em:
   - `packages/contracts/src/ipc-endpoints.ts` (`IPC_ENDPOINTS` + `IPC_GROUP_PATHS` para novo grupo)
   - `src/main/ipc/<group>-handlers.ts` + registro em `registerIpcGroups` (`src/main/index.ts:1007`)
   - `src/preload/index.ts` (`bridgeGroup` com decoders explícitos)
   - `src/renderer/src/preview/mock-openbot.ts` (ou `mock-*.ts` correspondente, garantindo conformidade com `OpenBotDesktopApi`)
7. **Paridade com Joined Servers:** features de agente, chat, rotina, memória, workflow ou servidor devem incluir rota em `src/main/team-api/route-*.ts`, dependências em `src/main/team-api/dependencies.ts`, capability opcional em `packages/contracts/src/team-protocol/*-v1.ts` e gating na UI para hosts antigos. Nunca criar branch `remote` que sempre lança erro silencioso ou retorna vazio sem justificativa explícita.
8. **Migrações SQLite imutáveis e sequenciais:** a última migração em `HEAD` é `0087-agent-routine-end-time.ts` (versão `87`). Anexar novas migrações a partir de `0088` em `src/backend/migrations/registry.ts`, nunca editar migrações anteriores, e validar `src/backend/openbot-database-schema-parity.test.ts` e `src/backend/released-schema-upgrade-migration.test.ts`.
9. **Formato de Workflows versionado:** `WORKFLOW_FORMAT` atual é `5` (`packages/contracts/src/ipc-workflow-format.ts`). Qualquer novo tipo de nó/campo incompatível eleva `WORKFLOW_FORMAT` para `6`, adiciona regra em `WORKFLOW_FORMAT_RULES`, guarda novos dados em `node.fields` e adiciona fixture em `scripts/workflow-format-e2e.ts`.
10. **Logging e redação de segredos:** usar apenas `createOpenBotLogger` de `@openbot/logging`. Nunca logar tokens, senhas ou payloads brutos de segredo; usar `registerSecretValue` / `redactText`.
11. **Verificação focada por alteração:** rodar testes focados (`MIMALLOC_ALLOW_THP=0 vitest run <arquivo>`), `biome check --config-path=biome.full.json <arquivos>`, `bun run typecheck:contracts`, `bun run typecheck:node` e `bun run typecheck:renderer` ao final de cada tarefa relevante.

---

## O que Já Existe em `HEAD` (`0b33e0f`) vs. O que Será Construído

| Melhoria | Já existe no checkout | Delta planejado |
| :--- | :--- | :--- |
| **M1** Políticas & Quarentena MCP | `approval-automation.ts` (booleano por agente), `attention-registry.ts`, `mcp-server-store.ts` | Matriz granular por categoria/ação (`allow`/`ask`/`deny`), hash SHA-256 de schema de tool MCP, quarentena automática em mutação e estágio opcional de Review/Approval |
| **M2** Sandbox & Rollback | `process-confinement.ts`, `workspace-sandbox.ts`, `thread-file-history.ts`, regexes `bwrap:` em `app-server-client.ts` e `claude-client.ts` | Detecção explícita de capacidade de sandbox no Linux/Docker (`#9746`), fallback Bubblewrap/container rootless claro, snapshots pré-turno incrementais CoW e "Desfazer turno" com detecção de conflito |
| **M3** FinOps, Forecast & Routing | `usage-collection.ts`, `usage-pricing.ts`, `usage-limit-gate.ts`, `model-choice.ts` (`LIGHT_MODELS`), `agent-backup-models-v1.ts` | Tetos de gasto USD/tokens com alerta 80% e auto-pause 100%, *burn rate* + previsão de esgotamento + troca proativa de backup (`#9406`), roteamento automático por complexidade (`#5143`) |
| **M4** `git worktree` & Diff Review | Fluxos de worktree apenas para dev do próprio OpenBot (`scripts/dev-stack.ts`) | Gerenciador de worktrees por thread/tarefa para repositórios anexados + painel de Diff Review inline com comentários enviados ao agente e ações de stage/revert/PR |
| **M5** RAG Híbrido Local & `MEMORY.md` | `memory-store.ts`, `agent-memories.ts`, `external-memory.ts` (Hindsight/Mem0), padrão host isolado ONNX (`voice-speech-host.ts`) | Índice local SQLite FTS5 + vetores via host ONNX isolado + busca híbrida RRF (`openbot.knowledge_search`) e sync bidirecional com `MEMORY.md` |
| **M6** Branching Nativo & Evals | `0048-agent-thread-branch.ts`, `agent-thread-branches-v1.ts`, `plans/010-branch-a-conversation.md`, `forkSession` em `claude-client.ts` (compaction), `"thread/fork"` em `app-server-client.ts` | Conectar fork nativo de sessão Claude e Codex na criação de branch + fallback por handoff + árvore visual de branches + suíte de Evals/Replay comparativo |
| **M7** Zero-Account & Malha Multi-Host | `server-mode.ts`, `remote-server-manager.ts`, `stored-p256-key.ts`, `team-webrtc-*` | Modo local sem conta `openbot.run` (`#24676`), pareamento direto LAN/Tailscale via P-256 + QR, e federação cross-server com envelope assinado, TTL e escolha de host por agente (`#3286`, `#31177`, `#2569`) |
| **M8** Feature Packs Modulares | Todos os domínios (`crm`, `near-wallet`, `meet`, `remote-desktop`, `voice`, `messaging`) iniciam acoplados em `src/main/index.ts` | `FeatureModuleRegistry` com lazy init, teardown limpo e toggles de ativação por pack em Settings |
| **M9** Workflows `code` + Dry-Run + OTLP | `WORKFLOW_FORMAT = 5`, `WORKFLOW_NODE_KINDS`, `browser-script.ts` (já usa `quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-sync`), `turn-traces.ts` | `WORKFLOW_FORMAT = 6`, nó `code` sandboxed reaproveitando QuickJS (limite RAM/tempo, sem host I/O), modo `dryRun` (`#17726`), nomes reais de ferramentas no Trace (`#3560`) e exportador OTLP/HTTP redigido |
| **M10** Perf, Chrome Pessoal, Dashboard & Dist | `dashboard-store.ts` (v3), `apps/browser-extension`, `electron-builder.yml`, `dev:bench:hotspots`, `dev:memory` | Otimizações de CPU/DOM no renderer (`#19713`), ponte opt-in para Chrome pessoal (`#6279`), múltiplas abas no Dashboard (`#23750`), Homebrew Cask (`#26499`), assinatura AppImage e Wayland via PipeWire |

---

## Mapa de Fases, Dependências e Priorização

```mermaid
flowchart TD
    F1A["M1: Action Policy & MCP Quarantine\n(migração 0088)"]
    F1B["M2: Sandboxing & Turn Rollback"]
    F1C["M3: FinOps, Forecast & Auto-Routing\n(migração 0089)"]
    F2A["M4: Git Worktree & Diff Review"]
    F2B["M5: Local Hybrid RAG & MEMORY.md\n(migração 0090)"]
    F2C["M6: Native Branching & Agent Evals\n(migração 0091)"]
    F3["M7: Zero-Account & Multi-Host Mesh"]
    F4A["M8: Feature Packs Modularization"]
    F4B["M9: Workflow Code/Dry-Run & OTLP\n(WORKFLOW_FORMAT 6)"]
    F4C["M10: Perf, Chrome Bridge, Dashboard Tabs & Dist"]

    F1A --> F1B
    F1A --> F1C
    F1B --> F2A
    F1C --> F2C
    F2A --> F2C
    F1A --> F3
    F2B --> F3
    F1C --> F4B
    F1A --> F4A
    F4A --> F4C
```

| Fase | Plano | Melhorias | Esforço | Impacto | Risco |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Fase 1** | [2026-12-23-phase-1-governance-finops-rollback.md](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-phase-1-governance-finops-rollback.md) | M1, M2, M3 | Alto | Crítico (segurança + custo) | Médio |
| **Fase 2** | [2026-12-23-phase-2-dev-worktrees-rag-evals.md](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-phase-2-dev-worktrees-rag-evals.md) | M4, M5, M6 | Alto | Muito alto (dev + memória + qualidade) | Médio |
| **Fase 3** | [2026-12-23-phase-3-mesh-and-zero-account.md](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-phase-3-mesh-and-zero-account.md) | M7A, M7B | Muito alto | Estratégico (autonomia + escala) | Alto |
| **Fase 4** | [2026-12-23-phase-4-workflows-otel-modularization-perf.md](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-phase-4-workflows-otel-modularization-perf.md) | M8, M9, M10 | Médio–Alto | Alto (estabilidade + DX + distribuição) | Médio |

### Registro Consolidado de Migrações, Capabilities e Grupos IPC

| Migração | Tabela(s) principal(is) | Fase | Melhoria |
| :--- | :--- | :--- | :--- |
| `0088-action-policies-and-mcp-quarantine.ts` | `action_policy_rules`, `mcp_tool_approvals` | Fase 1 | M1 |
| `0089-budgets-and-routing.ts` | `budget_policies`, `budget_alerts`, `routing_policies` | Fase 1 | M3 |
| `0090-local-rag-index.ts` | `rag_sources`, `rag_documents`, `rag_chunks`, `rag_chunks_fts` | Fase 2 | M5 |
| `0091-agent-evals.ts` | `eval_suites`, `eval_cases`, `eval_runs`, `eval_results` | Fase 2 | M6 |

| Capability Team API (`packages/contracts/src/team-protocol/`) | Novo Grupo IPC (`IPC_ENDPOINTS` / `IPC_GROUP_PATHS`) | Melhoria |
| :--- | :--- | :--- |
| `action-policy-v1` (`action-policy-v1.ts`) | `actionPolicy: "actionPolicy"` | M1 |
| `turn-rollback-v1` (`turn-rollback-v1.ts`) | `turnSnapshots: "turnSnapshots"` | M2 |
| `finops-budgets-v1` (`finops-budgets-v1.ts`) | `finops: "finops"` | M3 |
| `git-worktree-v1` (`git-worktree-v1.ts`) | `gitWorkspace: "gitWorkspace"` | M4 |
| `local-rag-v1` (`local-rag-v1.ts`) | `localRag: "localRag"` | M5 |
| `agent-evals-v1` (`agent-evals-v1.ts`) | `agentEvals: "agentEvals"` | M6 |
| `host-federation-v1` (`host-federation-v1.ts`) | `hostMesh: "hostMesh"` | M7 |
| *(estende `WORKFLOW_FORMAT = 6`)* | *(reaproveita `workflows`)* | M9 |
| `dashboard-tabs-v1` *(opcional se quebrar schema v3)* | *(estende `storage`/dashboard)* | M10 |

---

## Review Focus Global

Os 5 modos de falha de maior severidade transversal que todo executor e revisor deve auditar em todas as fases:

1. **Bypass de quarentena MCP em reconexão/mutação silenciosa (M1):** um servidor MCP já aprovado altera a `description` ou `inputSchema` de uma tool ao reconectar; o motor deve comparar o hash SHA-256 canônico e re-quarentenar imediatamente, nunca herdando aprovação anterior.
2. **Rollback destruindo edição manual fora do turno (M2):** o usuário edita manualmente um arquivo depois do turno T1 e antes de clicar "Desfazer T1"; o rollback deve detectar divergência de hash pós-turno e exigir escolha explícita (abortar, aplicar por arquivo ou forçar), jamais sobrescrevendo silenciosamente.
3. **Auto-pause de orçamento interrompendo transação/tool no meio (M3):** atingir 100% do budget durante uma escrita de arquivo ou tool MCP deve bloquear o **próximo turno/request** e concluir/abortar o passo atual de forma limpa (sem deixar SQLite ou locks abertos).
4. **Colisão ou corrupção de `git worktree` em repos com dirty index ou submódulos (M4):** criar/limpar worktrees com alterações locais não commitadas ou `git` sem suporte deve falhar de modo seguro e preservar os arquivos do usuário, além de bloquear path traversal fora da raiz do repo.
5. **Loop infinito ou replay de mensagens na federação cross-server (M7B):** dois agentes em hosts distintos mencionando um ao outro continuamente devem ser contidos por `hopCount`/`maxHops`, `messageId` idempotente e janela de expiração de assinatura P-256 (anti-replay).

---

## Ordem Recomendada de Início

1. Preparar Node `>=24.0.0`, Bun `1.4.2` e rodar `bun install --frozen-lockfile`.
2. Executar **Fase 1** (`M1` → `M2` → `M3`) primeiro: fecha o maior risco de segurança/custo do produto e cria as primitivas de política e rollback usadas pelas fases seguintes.
3. Em seguida, executar **Fase 2** (`M4` → `M5` → `M6`) para maximizar produtividade diária de engenharia e qualidade de agentes.
4. Por fim, avançar para **Fase 3** (`M7A` antes de `M7B`) e **Fase 4** (`M8` em paralelo com `M9`/`M10`, já que `M8` reduz o custo de testar as superfícies restantes).
