import type { TurnRollbackResult, TurnSnapshotDiff, TurnSnapshotEntryKind } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  Badge,
  ConfirmDialog,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@openbot/ui";
import { For, Show } from "solid-js";
import { useText } from "../../text";

export interface TurnRollbackDialogProps {
  readonly open: boolean;
  readonly diff: TurnSnapshotDiff | null;
  readonly result: TurnRollbackResult | null;
  readonly pending?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (force: boolean) => void | Promise<void>;
}

const ENTRY_KIND_KEYS = {
  modified: "conversation.rollback.kind.modified",
  created: "conversation.rollback.kind.created",
  deleted: "conversation.rollback.kind.deleted",
} as const satisfies Record<TurnSnapshotEntryKind, AppTextKey>;

function entryVariant(kind: TurnSnapshotEntryKind): "warning-light" | "success-light" | "destructive-light" {
  switch (kind) {
    case "modified":
      return "warning-light";
    case "created":
      return "success-light";
    case "deleted":
      return "destructive-light";
  }
}

export function TurnRollbackDialog(props: TurnRollbackDialogProps) {
  const { t } = useText();
  const hasConflicts = () => props.result?.status === "conflict" && props.result.conflicts.length > 0;

  return (
    <ConfirmDialog
      open={props.open}
      tone="destructive"
      pending={props.pending}
      title={t("conversation.rollback.title")}
      description={t("conversation.rollback.description")}
      confirmLabel={hasConflicts() ? t("conversation.rollback.forceConfirm") : t("conversation.rollback.confirm")}
      cancelLabel={t("conversation.rollback.cancel")}
      onCancel={props.onCancel}
      onConfirm={() => props.onConfirm(hasConflicts())}
    >
      <Show when={hasConflicts()}>
        <Alert tone="warning" role="alert">
          <AlertContent>
            <AlertDescription>
              {t("conversation.rollback.conflictWarning", { count: props.result?.conflicts.length ?? 0 })}
            </AlertDescription>
          </AlertContent>
        </Alert>
      </Show>
      <Show
        when={(props.diff?.entries.length ?? 0) > 0}
        fallback={
          <Alert tone="neutral">
            <AlertContent>
              <AlertDescription>{t("conversation.rollback.empty")}</AlertDescription>
            </AlertContent>
          </Alert>
        }
      >
        <ItemGroup class="settings-modal-card">
          <For each={props.diff?.entries ?? []}>
            {(entry) => (
              <Item>
                <ItemContent>
                  <ItemTitle>{entry.path}</ItemTitle>
                  <Show when={props.result?.conflicts.includes(entry.path)}>
                    <ItemDescription>{t("conversation.rollback.fileConflict")}</ItemDescription>
                  </Show>
                </ItemContent>
                <ItemActions>
                  <Badge variant={entryVariant(entry.kind)}>{t(ENTRY_KIND_KEYS[entry.kind])}</Badge>
                </ItemActions>
              </Item>
            )}
          </For>
        </ItemGroup>
      </Show>
    </ConfirmDialog>
  );
}
