import type { ActionPolicySnapshot, ServerSummary, UpsertActionPolicyRuleInput } from "@openbot/contracts/ipc";
import { ACTION_POLICY_CAPABILITY } from "@openbot/contracts/team-protocol/action-policy-v1";
import { Alert, AlertContent, AlertDescription } from "@openbot/ui";
import { ActionPolicyPanel } from "@openbot/ui/features/settings/ActionPolicyPanel";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { serverCanAdminister } from "./server-capabilities";

export interface ServerActionPolicySectionProps {
  readonly server: ServerSummary;
  readonly active: boolean;
  readonly menuMount?: Element | undefined;
}

export function ServerActionPolicySection(props: ServerActionPolicySectionProps) {
  const { t, errorMessage } = useText();
  const [snapshot, setSnapshot] = createSignal<ActionPolicySnapshot | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  let generation = 0;

  const supported = () => serverCanAdminister(props.server, ACTION_POLICY_CAPABILITY);

  async function refresh(serverId: string): Promise<void> {
    const current = ++generation;
    try {
      const next = await window.openbot.actionPolicy.list(serverId);
      if (current !== generation) return;
      setSnapshot(next);
      setLoadError(null);
    } catch (error: unknown) {
      if (current !== generation) return;
      setLoadError(errorMessage(error, t("server.actionPolicy.loadFailed")));
    }
  }

  createEffect(
    () => (props.active && supported() ? props.server.id : null),
    (serverId) => {
      if (serverId) untrack(() => void refresh(serverId));
    },
  );

  async function mutate(run: (serverId: string) => Promise<void>): Promise<void> {
    const serverId = props.server.id;
    setBusy(true);
    try {
      await run(serverId);
      await refresh(serverId);
    } catch (error: unknown) {
      setLoadError(errorMessage(error, t("server.actionPolicy.updateFailed")));
    } finally {
      setBusy(false);
    }
  }

  const handleUpsertRule = (input: UpsertActionPolicyRuleInput) =>
    mutate(async (serverId) => {
      await window.openbot.actionPolicy.upsertRule(input, serverId);
    });

  const handleDeleteRule = (id: string) =>
    mutate(async (serverId) => {
      await window.openbot.actionPolicy.deleteRule({ id }, serverId);
    });

  const handleReviewMcpTool = (input: {
    serverId: string;
    toolName: string;
    schemaHash: string;
    decision: "approved" | "denied";
  }) =>
    mutate(async (serverId) => {
      await window.openbot.actionPolicy.reviewMcpTool(input, serverId);
    });

  return (
    <Show when={props.server.kind === "local" || props.server.role === "owner" || props.server.role === "admin"}>
      <Show when={loadError()}>
        {(message) => (
          <Alert tone="danger" role="alert">
            <AlertContent>
              <AlertDescription>{message()}</AlertDescription>
            </AlertContent>
          </Alert>
        )}
      </Show>
      <ActionPolicyPanel
        snapshot={snapshot()}
        supported={supported()}
        busy={busy()}
        menuMount={props.menuMount}
        onUpsertRule={handleUpsertRule}
        onDeleteRule={handleDeleteRule}
        onReviewMcpTool={handleReviewMcpTool}
      />
    </Show>
  );
}
