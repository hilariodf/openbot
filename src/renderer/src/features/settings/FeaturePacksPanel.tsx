import type { FeaturePackId, FeaturePackStatus } from "@openbot/contracts/feature-packs";
import type { AppTextKey } from "@openbot/i18n";
import {
  Badge,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  Switch,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { For } from "solid-js";

const PACK_LABEL_KEYS = {
  crm: "settings.featurePacks.pack.crm",
  "near-wallet": "settings.featurePacks.pack.near-wallet",
  "google-meet": "settings.featurePacks.pack.google-meet",
  "remote-desktop": "settings.featurePacks.pack.remote-desktop",
  "local-voice-onnx": "settings.featurePacks.pack.local-voice-onnx",
  messaging: "settings.featurePacks.pack.messaging",
} as const satisfies Record<FeaturePackId, AppTextKey>;

export interface FeaturePacksPanelProps {
  readonly packs: readonly FeaturePackStatus[];
  readonly busy?: boolean;
  readonly onToggle: (id: FeaturePackId, enabled: boolean) => void | Promise<void>;
}

export function FeaturePacksPanel(props: FeaturePacksPanelProps) {
  const { t } = useText();

  return (
    <SettingsSection title={t("settings.featurePacks.title")} description={t("settings.featurePacks.description")}>
      <ItemGroup class="settings-modal-card">
        <For each={props.packs}>
          {(pack) => (
            <Item>
              <ItemContent>
                <ItemTitle>{t(PACK_LABEL_KEYS[pack.id])}</ItemTitle>
                <ItemDescription>
                  {pack.enabled ? t("settings.featurePacks.enabled") : t("settings.featurePacks.disabled")}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Badge variant={pack.enabled ? "success-light" : "outline"}>
                  {pack.enabled ? t("settings.featurePacks.enabled") : t("settings.featurePacks.disabled")}
                </Badge>
                <Switch
                  checked={pack.enabled}
                  disabled={props.busy}
                  aria-label={t(PACK_LABEL_KEYS[pack.id])}
                  onChange={(checked) => void props.onToggle(pack.id, checked)}
                />
              </ItemActions>
            </Item>
          )}
        </For>
      </ItemGroup>
    </SettingsSection>
  );
}
