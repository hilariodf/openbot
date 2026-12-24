import type { DirectPairingTicket, LocalHostIdentity, MeshPeerRecord } from "@openbot/contracts/ipc";
import {
  Alert,
  AlertContent,
  AlertDescription,
  Badge,
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  Text,
} from "@openbot/ui";
import { QrCode } from "@openbot/ui/qr-code";
import { useText } from "@openbot/ui/text";
import { For, Show } from "solid-js";

export interface HostMeshPanelProps {
  readonly identity: LocalHostIdentity | null;
  readonly ticket: DirectPairingTicket | null;
  readonly peers: readonly MeshPeerRecord[];
  readonly supported: boolean;
  readonly busy?: boolean;
  readonly onCreateTicket: () => void | Promise<void>;
  readonly onRemovePeer: (peerId: string) => void | Promise<void>;
}

export function HostMeshPanel(props: HostMeshPanelProps) {
  const { t } = useText();
  const pairingPayload = () => {
    const ticket = props.ticket;
    if (!ticket) return null;
    return JSON.stringify(ticket);
  };

  return (
    <SettingsSection title={t("server.hostMesh.title")} description={t("server.hostMesh.description")}>
      <Show
        when={props.supported}
        fallback={
          <Alert tone="warning">
            <AlertContent>
              <AlertDescription>{t("server.hostMesh.unsupported")}</AlertDescription>
            </AlertContent>
          </Alert>
        }
      >
        <Show when={props.identity}>
          {(identity) => (
            <ItemGroup class="settings-modal-card">
              <Item>
                <ItemContent>
                  <ItemTitle>{identity().hostId}</ItemTitle>
                  <ItemDescription>
                    {t("server.hostMesh.fingerprint", { fingerprint: identity().fingerprint })}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Badge variant="info-light">{identity().mode}</Badge>
                </ItemActions>
              </Item>
            </ItemGroup>
          )}
        </Show>

        <div class="flex items-center gap-2">
          <Button size="sm" variant="default" disabled={props.busy} onClick={() => void props.onCreateTicket()}>
            {t("server.hostMesh.generateQr")}
          </Button>
        </div>

        <Show when={pairingPayload()}>
          {(payload) => (
            <div class="flex flex-col items-start gap-2 rounded-md border border-border p-4">
              <QrCode value={payload()} label={t("server.hostMesh.qrLabel")} size={196} />
              <Text variant="label-sm">
                {t("server.hostMesh.expiresAt", { expiresAt: props.ticket?.expiresAt ?? "" })}
              </Text>
            </div>
          )}
        </Show>

        <Show
          when={props.peers.length > 0}
          fallback={
            <Alert tone="neutral">
              <AlertContent>
                <AlertDescription>{t("server.hostMesh.emptyPeers")}</AlertDescription>
              </AlertContent>
            </Alert>
          }
        >
          <ItemGroup class="settings-modal-card">
            <For each={props.peers}>
              {(peer) => (
                <Item>
                  <ItemContent>
                    <ItemTitle>{peer.label}</ItemTitle>
                    <ItemDescription>
                      {peer.latencyMs !== null
                        ? t("server.hostMesh.peerLatency", { url: peer.endpointUrl, ms: Math.round(peer.latencyMs) })
                        : peer.endpointUrl}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Badge variant={peer.online ? "success-light" : "warning-light"}>
                      {peer.online ? t("server.hostMesh.online") : t("server.hostMesh.offline")}
                    </Badge>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={props.busy}
                      onClick={() => void props.onRemovePeer(peer.peerId)}
                    >
                      {t("server.hostMesh.removePeer")}
                    </Button>
                  </ItemActions>
                </Item>
              )}
            </For>
          </ItemGroup>
        </Show>
      </Show>
    </SettingsSection>
  );
}
