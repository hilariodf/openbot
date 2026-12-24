import { Badge, Button } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { Show } from "solid-js";
import { BranchIcon } from "../ConversationIcons";

export type BranchForkModeIndicator = "native_fork" | "transcript_handoff";

export interface AgentThreadBranchSource {
  throughMessageId: string;
  label: string | null;
  mode?: BranchForkModeIndicator | undefined;
  onOpen?: (() => void) | undefined;
}

export function BranchDivider(props: { source: AgentThreadBranchSource }) {
  const { t } = useText();
  const text = () =>
    props.source.label === null
      ? t("conversation.threads.branch.fromDeleted")
      : t("conversation.threads.branch.from", { title: props.source.label });
  return (
    <div class="agent-thread-branch-divider">
      <hr />
      <Show
        when={props.source.label !== null && props.source.onOpen}
        fallback={
          <span class="agent-thread-branch-text">
            <BranchIcon />
            <span>{text()}</span>
          </span>
        }
      >
        {(onOpen) => (
          <Button variant="ghost" size="xs" class="agent-thread-branch-link" onClick={() => onOpen()()}>
            <BranchIcon />
            <span>{text()}</span>
          </Button>
        )}
      </Show>
      <Show when={props.source.mode}>
        {(mode) => (
          <Badge variant={mode() === "native_fork" ? "info-light" : "outline"}>
            {mode() === "native_fork"
              ? t("conversation.threads.branch.mode.nativeFork")
              : t("conversation.threads.branch.mode.transcriptHandoff")}
          </Badge>
        )}
      </Show>
      <hr />
    </div>
  );
}
