# Fase 3: Independência Local (Zero-Account) e Malha Multi-Host (M7A & M7B)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir operação 100% local sem exigir conta em `openbot.run` com pareamento direto em LAN/Tailscale via chaves P-256 (M7A — `#24676`), e conectar múltiplos hosts confiáveis em uma malha federada onde agentes de máquinas diferentes (ex.: VPS 24/7 + MacBook + PC GPU) colaboram nos mesmos canais e delegam tarefas/Computer Use (M7B — `#3286`, `#31177`, `#2569`).

**Architecture:** Reaproveita o par de chaves P-256 persistido e criptografado de `src/main/stored-p256-key.ts`, o servidor de controle de `src/main/server-mode.ts` e o cliente remoto em `src/main/remote-server-manager.ts`. O modo zero-account é uma camada paralela de identidade local (`local-only-auth.ts`) — nunca altera nem quebra o fluxo existente de `central-auth-manager.ts` para quem usa `openbot.run`.

**Tech Stack:** TypeScript 7, Effect 4.2.1, WebCrypto P-256 (ECDSA + ECDH), HTTP/WebSocket direto em LAN/Tailscale (com TLS/pinning), QR Code (`qrcode`), SolidJS 2, Biome 2.5.13, Vitest 4.

**Spec:** [Roadmap Mestre M1–M10](file:///home/antigravity/openbot/docs/superpowers/plans/2026-12-23-openbot-enhancements-roadmap.md) (commit base `0b33e0febb1991df2f168a779fc0d65f02e7404e`).

## Global Constraints

- Preservar total compatibilidade com contas `openbot.run` e hosts remotos existentes (`central-auth-manager.ts`).
- `packages/contracts/src/ipc-host-mesh.ts` e `packages/contracts/src/team-protocol/host-federation-v1.ts` devem permanecer puros (sem `node:*`).
- Nenhuma chave privada P-256 ou token de pareamento pode ser gravado em texto plano ou logado; sempre usar `SecretCipher` (`provider-credential-store.ts`) e `registerSecretValue` (`@openbot/logging`).
- Respeitar `action-policy-v1` (Fase 1 / M1): uma delegação remota nunca pode elevar privilégios no host de destino.

## Review Focus

1. **Loop infinito de mensagens entre agentes de hosts distintos:** dois agentes em hosts A e B respondendo um ao outro em um canal federado devem parar imediatamente ao atingir `maxHops` (padrão `6`) ou ao detectar `messageId` já processado.
2. **Replay ou spoofing de envelope federado:** qualquer envelope assinado com `timestamp` fora da janela de skew (`±120s`), `nonce` repetido ou assinatura P-256 de chave não-pinada deve ser rejeitado com erro explícito `federation_auth_failed`.
3. **Host offline/partição de rede:** ao perder conexão com um peer da malha, mensagens destinadas ao agente daquele host devem ficar enfileiradas de forma durável (status `peer_offline`) em vez de serem descartadas ou travarem o canal local.
4. **Pareamento LAN exposto a endereços não privados:** o listener direto só aceita interfaces configuradas (loopback, LAN RFC1918 ou CIDR Tailscale `100.64.0.0/10`) por padrão, com token efêmero de uso único (TTL 5 min) no QR Code.
5. **Elevação de privilégio em delegação cross-host:** um agente com `Workspace only` no host A não pode pedir Computer Use `Full access` no host B; o host B sempre aplica sua própria política local `action-policy-v1`.

---

## Parte A — M7A: Modo 100% Local (Zero-Account) + Pareamento Direto LAN / Tailscale (`#24676`)

### Task 1: Contratos e Identidade Local P-256 (`local-only-auth.ts`)

**Files:**
- Create: `packages/contracts/src/ipc-host-mesh.ts`
- Modify: `packages/contracts/src/ipc-endpoints.ts` (grupo `hostMesh`)
- Create: `src/main/local-only-auth.ts`
- Modify: `src/main/server-mode.ts` (aceitar inicialização com flag `--local-only` / `OPENBOT_LOCAL_ONLY=1` sem exigir `openbot.run`)
- Test: `src/main/local-only-auth.test.ts`

**Interfaces:**
- Consumes: `loadStoredP256Key` (`src/main/stored-p256-key.ts`), `SecretCipher`.
- Produces:
  - `interface LocalHostIdentity { hostId: string; publicKey: string; fingerprint: string; mode: "local-only" | "account" }`
  - `interface DirectPairingTicket { hostId: string; endpointUrl: string; publicKey: string; oneTimeToken: string; expiresAt: string }`
  - `createLocalHostIdentity(): Effect.Effect<LocalHostIdentity, RemoteWorkflowError>`
  - `createPairingTicket(endpointUrl: string): Effect.Effect<DirectPairingTicket, RemoteWorkflowError>` (TTL 300s, token criptograficamente aleatório)
  - `redeemPairingTicket(input: { ticketToken: string; clientPublicKey: string; label: string }): Effect.Effect<{ peerId: string; sessionToken: string }, PairingError>`

- [ ] **Step 1: Escrever testes TDD para criação de identidade, expiração de QR e uso único do token**
  - `test("pairing ticket expires after 5 minutes and cannot be redeemed twice")` *(Review Focus #4)*
  - `test("server-mode initializes cleanly in local-only mode without openbot.run credentials")`
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar `ipc-host-mesh.ts`, `local-only-auth.ts` e flag em `server-mode.ts`**
- [ ] **Step 4: Rodar testes + lint + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/main/local-only-auth.test.ts && bun run typecheck:contracts && bun run typecheck:node`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/ipc-host-mesh.ts packages/contracts/src/ipc-endpoints.ts src/main/local-only-auth.ts src/main/server-mode.ts src/main/local-only-auth.test.ts
git commit -m "feat(mesh): add zero-account P-256 local identity and pairing tickets"
```

---

### Task 2: Transporte Direto LAN / Tailscale (`direct-mesh-transport.ts`)

**Files:**
- Create: `src/main/direct-mesh-transport.ts`
- Modify: `src/main/remote-server-manager.ts` (suportar conexão direta `kind: "direct-mesh"` com pinning de chave pública além do transporte Signal/WebRTC atual)
- Test: `src/main/direct-mesh-transport.test.ts`

**Interfaces:**
- Consumes: `LocalHostIdentity`, `DirectPairingTicket` da Task 1.
- Produces:
  - `isAllowedDirectBindAddress(address: string): boolean` (aceita `127.0.0.1`, `::1`, RFC1918 `10/8`, `172.16/12`, `192.168/16`, Tailscale CGNAT `100.64.0.0/10`)
  - `startDirectListener(options: DirectListenerOptions): Effect.Effect<{ url: string; close(): Effect.Effect<void> }, TransportError>`
  - `connectDirectPeer(target: { endpointUrl: string; pinnedPublicKey: string; sessionToken: string }): Effect.Effect<DirectPeerClient, TransportError>`

- [ ] **Step 1: Escrever testes TDD (loopback real, recusa de chave pública trocada e filtro CIDR)** *(Review Focus #2, #4)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar `direct-mesh-transport.ts` e adaptador em `remote-server-manager.ts`**
- [ ] **Step 4: Rodar testes + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/main/direct-mesh-transport.test.ts && bun run typecheck:node`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/direct-mesh-transport.ts src/main/remote-server-manager.ts src/main/direct-mesh-transport.test.ts
git commit -m "feat(mesh): add P-256 pinned direct LAN/Tailscale transport"
```

---

## Parte B — M7B: Malha Multi-Host & Federação Cross-Server (`#3286`, `#31177`, `#2569`)

### Task 3: Protocolo `host-federation-v1`, Envelopes Assinados e Anti-Loop

**Files:**
- Create: `packages/contracts/src/team-protocol/host-federation-v1.ts`
- Create: `src/main/cross-server-federation.ts`
- Create: `src/main/team-api/route-federation.ts`
- Modify: `src/main/team-api/dependencies.ts`
- Test: `src/main/cross-server-federation.test.ts`

**Interfaces:**
- Produces:
  - `HOST_FEDERATION_CAPABILITY = "host-federation-v1"`
  - `interface FederatedEnvelope { messageId: string; originHostId: string; targetHostId: string; channelId: string; senderAgentId: string; targetAgentId?: string; hopCount: number; maxHops: number; timestamp: string; nonce: string; payload: FederatedPayload; signature: string }`
  - `signEnvelope(input: Omit<FederatedEnvelope, "signature">): Effect.Effect<FederatedEnvelope>`
  - `verifyAndDeliverEnvelope(envelope: FederatedEnvelope): Effect.Effect<DeliveryOutcome, FederationError>` (rejeita skew `> 120s`, nonce duplicado, assinatura inválida e `hopCount >= maxHops`; aplica política local `action-policy-v1`)
  - Suporte a fila durável quando peer está offline (`peer_offline`).

- [ ] **Step 1: Escrever testes TDD cobrindo todos os itens de segurança da malha**
  - `test("stops cross-server ping-pong when hopCount reaches maxHops")` *(Review Focus #1)*
  - `test("rejects replayed nonce and expired timestamp skew > 120s")` *(Review Focus #2)*
  - `test("queues outbound envelope persistently when target peer is offline")` *(Review Focus #3)*
  - `test("target host evaluates its own action-policy-v1 before running remote task or computer-use")` *(Review Focus #5)*
- [ ] **Step 2: Confirmar falha**
- [ ] **Step 3: Implementar protocolo, `cross-server-federation.ts` e `route-federation.ts`**
- [ ] **Step 4: Rodar testes + lint + typecheck**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/main/cross-server-federation.test.ts && bun run typecheck:contracts && bun run typecheck:node`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/team-protocol/host-federation-v1.ts src/main/cross-server-federation.ts src/main/team-api/route-federation.ts src/main/team-api/dependencies.ts src/main/cross-server-federation.test.ts
git commit -m "feat(mesh): add signed cross-server federation with anti-loop and replay protection"
```

---

### Task 4: IPC, Preload, Mock e UI de Topologia Multi-Host / Escolha de Host por Agente

**Files:**
- Create: `src/main/ipc/host-mesh-handlers.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/preview/mock-openbot.ts`
- Create: `src/renderer/src/features/servers/HostMeshPanel.tsx` (QR Code de pareamento local, lista de peers, status online/latência, seleção de host de execução por agente `#31177`)
- Test: `src/main/ipc-channel-coverage.test.ts`

**Interfaces:**
- Consumes: `local-only-auth.ts`, `direct-mesh-transport.ts`, `cross-server-federation.ts`.
- Produces: grupo IPC `hostMesh` completo (`getLocalIdentity`, `createPairingTicket`, `pairPeer`, `listPeers`, `removePeer`, `assignAgentHost`) + UI com fallback claro quando host não tem `host-federation-v1`.

- [ ] **Step 1: Adicionar endpoints em `host-mesh-handlers.ts`, `index.ts`, `preload/index.ts` e `mock-openbot.ts`**
- [ ] **Step 2: Implementar `HostMeshPanel.tsx` com renderização de QR via `qrcode` e seletor de host**
- [ ] **Step 3: Verificar coverage IPC e typecheck completo**

Run: `MIMALLOC_ALLOW_THP=0 vitest run src/main/ipc-channel-coverage.test.ts && bun run typecheck:node && bun run typecheck:renderer`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/main/ipc/host-mesh-handlers.ts src/main/index.ts src/preload/index.ts src/renderer/src/preview/mock-openbot.ts src/renderer/src/features/servers/HostMeshPanel.tsx
git commit -m "feat(mesh): add host mesh IPC handlers and pairing topology UI"
```
