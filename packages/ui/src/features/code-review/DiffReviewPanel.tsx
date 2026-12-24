import type { GitDiffFile, GitDiffSnapshot, GitFileAction, GitFileStatus } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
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
  Textarea,
} from "@openbot/ui";
import { createSignal, For, Show } from "solid-js";
import { useText } from "../../text";

export interface DiffReviewCommentPayload {
  readonly path: string;
  readonly line: number | null;
  readonly comment: string;
  readonly formattedInstruction: string;
}

export interface DiffReviewPanelProps {
  readonly snapshot: GitDiffSnapshot | null;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onRefresh: () => void | Promise<void>;
  readonly onFileAction: (path: string, action: GitFileAction) => void | Promise<void>;
  readonly onOpenPr: () => void | Promise<void>;
  readonly onSubmitComment: (payload: DiffReviewCommentPayload) => void | Promise<void>;
}

const FILE_STATUS_KEYS = {
  modified: "conversation.diffReview.status.modified",
  added: "conversation.diffReview.status.added",
  deleted: "conversation.diffReview.status.deleted",
  renamed: "conversation.diffReview.status.renamed",
  untracked: "conversation.diffReview.status.untracked",
} as const satisfies Record<GitFileStatus, AppTextKey>;

function statusVariant(status: GitFileStatus): "warning-light" | "success-light" | "destructive-light" | "outline" {
  switch (status) {
    case "modified":
    case "renamed":
      return "warning-light";
    case "added":
    case "untracked":
      return "success-light";
    case "deleted":
      return "destructive-light";
    default:
      return "outline";
  }
}

export function formatDiffReviewComment(path: string, line: number | null, comment: string): string {
  const location = line !== null ? `${path}:${line}` : path;
  return `${location} — ${comment.trim()}`;
}

export function DiffReviewPanel(props: DiffReviewPanelProps) {
  const { t } = useText();
  const [selectedPath, setSelectedPath] = createSignal<string | null>(null);
  const [selectedLine, setSelectedLine] = createSignal<number | null>(null);
  const [commentText, setCommentText] = createSignal("");

  const activeFile = (): GitDiffFile | null => {
    const files = props.snapshot?.files ?? [];
    if (files.length === 0) return null;
    const target = selectedPath();
    return files.find((file) => file.path === target) ?? files[0] ?? null;
  };

  const diffLines = () => {
    const file = activeFile();
    if (!file || file.diff.length === 0) return [];
    return file.diff.split("\n").map((text, index) => ({ number: index + 1, text }));
  };

  const submitComment = async () => {
    const file = activeFile();
    const trimmed = commentText().trim();
    if (!file || trimmed.length === 0) return;
    const line = selectedLine();
    await props.onSubmitComment({
      path: file.path,
      line,
      comment: trimmed,
      formattedInstruction: formatDiffReviewComment(file.path, line, trimmed),
    });
    setCommentText("");
    setSelectedLine(null);
  };

  return (
    <SettingsSection
      title={t("conversation.diffReview.title")}
      description={props.snapshot?.branchName ?? t("conversation.diffReview.description")}
    >
      <div class="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={props.busy} onClick={() => void props.onRefresh()}>
          {t("conversation.diffReview.refresh")}
        </Button>
        <Button
          size="sm"
          variant="default"
          disabled={props.busy || !props.snapshot}
          onClick={() => void props.onOpenPr()}
        >
          {t("conversation.diffReview.openPr")}
        </Button>
      </div>

      <Show when={props.error}>
        {(message) => (
          <Alert tone="danger" role="alert">
            <AlertContent>
              <AlertDescription>{message()}</AlertDescription>
            </AlertContent>
          </Alert>
        )}
      </Show>

      <Show
        when={(props.snapshot?.files.length ?? 0) > 0}
        fallback={
          <Alert tone="neutral">
            <AlertContent>
              <AlertDescription>{t("conversation.diffReview.empty")}</AlertDescription>
            </AlertContent>
          </Alert>
        }
      >
        <ItemGroup class="settings-modal-card">
          <For each={props.snapshot?.files ?? []}>
            {(file) => (
              <Item>
                <ItemContent>
                  <ItemTitle>{file.path}</ItemTitle>
                  <ItemDescription>
                    {file.staged ? t("conversation.diffReview.staged") : t("conversation.diffReview.unstaged")}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Badge variant={statusVariant(file.status)}>{t(FILE_STATUS_KEYS[file.status])}</Badge>
                  <Button
                    size="sm"
                    variant={activeFile()?.path === file.path ? "default" : "ghost"}
                    onClick={() => {
                      setSelectedPath(file.path);
                      setSelectedLine(null);
                    }}
                  >
                    {t("conversation.diffReview.inspect")}
                  </Button>
                  <Show when={!file.staged}>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={props.busy}
                      onClick={() => void props.onFileAction(file.path, "stage")}
                    >
                      {t("conversation.diffReview.stage")}
                    </Button>
                  </Show>
                  <Show when={file.staged}>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={props.busy}
                      onClick={() => void props.onFileAction(file.path, "unstage")}
                    >
                      {t("conversation.diffReview.unstage")}
                    </Button>
                  </Show>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={props.busy}
                    onClick={() => void props.onFileAction(file.path, "discard")}
                  >
                    {t("conversation.diffReview.discard")}
                  </Button>
                </ItemActions>
              </Item>
            )}
          </For>
        </ItemGroup>

        <Show when={activeFile()}>
          {(file) => (
            <div class="flex flex-col gap-3">
              <Text variant="label-sm">{file().path}</Text>
              <div class="max-h-80 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-xs">
                <For each={diffLines()}>
                  {(line) => (
                    <div class="flex items-start justify-between gap-2 px-1">
                      <span class="select-none text-muted-foreground">{line.number}</span>
                      <span class="min-w-0 flex-1 whitespace-pre-wrap break-all">{line.text}</span>
                      <Button size="sm" variant="ghost" onClick={() => setSelectedLine(line.number)}>
                        {t("conversation.diffReview.commentLine")}
                      </Button>
                    </div>
                  )}
                </For>
              </div>
              <div class="flex flex-col gap-2">
                <Text variant="label-sm">
                  {selectedLine() !== null
                    ? t("conversation.diffReview.commentTargetLine", { path: file().path, line: selectedLine() ?? 0 })
                    : t("conversation.diffReview.commentTargetFile", { path: file().path })}
                </Text>
                <Textarea
                  value={commentText()}
                  placeholder={t("conversation.diffReview.commentPlaceholder")}
                  onInput={(event) => setCommentText(event.currentTarget.value)}
                />
                <div class="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="default"
                    disabled={props.busy || commentText().trim().length === 0}
                    onClick={() => void submitComment()}
                  >
                    {t("conversation.diffReview.sendComment")}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </Show>
      </Show>
    </SettingsSection>
  );
}
