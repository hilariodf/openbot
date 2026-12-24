import {
  ACTION_CATEGORIES,
  ACTION_DECISIONS,
  type ActionCategory,
  type ActionDecision,
  type ActionPolicyRule,
  type ActionPolicyScope,
  type ActionPolicySnapshot,
  type McpToolApproval,
  type UpsertActionPolicyRuleInput,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  Badge,
  Button,
  Checkbox,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  Text,
} from "@openbot/ui";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { useText } from "../../text";

export interface ActionPolicyPanelProps {
  readonly snapshot: ActionPolicySnapshot | null;
  readonly supported: boolean;
  readonly busy?: boolean;
  readonly menuMount?: Element | undefined;
  readonly onUpsertRule: (input: UpsertActionPolicyRuleInput) => void | Promise<void>;
  readonly onDeleteRule: (id: string) => void | Promise<void>;
  readonly onReviewMcpTool: (input: {
    serverId: string;
    toolName: string;
    schemaHash: string;
    decision: "approved" | "denied";
  }) => void | Promise<void>;
}

const SCOPES: readonly ActionPolicyScope[] = ["server", "agent"];

const CATEGORY_LABEL_KEYS = {
  read: "server.actionPolicy.category.read",
  workspace_write: "server.actionPolicy.category.workspace_write",
  external_write: "server.actionPolicy.category.external_write",
  shell_destructive: "server.actionPolicy.category.shell_destructive",
  network_egress: "server.actionPolicy.category.network_egress",
  messaging_send: "server.actionPolicy.category.messaging_send",
  payment_action: "server.actionPolicy.category.payment_action",
  mcp_tool: "server.actionPolicy.category.mcp_tool",
} as const satisfies Record<ActionCategory, AppTextKey>;

const SCOPE_LABEL_KEYS = {
  server: "server.actionPolicy.scopeServer",
  agent: "server.actionPolicy.scopeAgent",
} as const satisfies Record<ActionPolicyScope, AppTextKey>;

const DECISION_LABEL_KEYS = {
  allow: "server.actionPolicy.allow",
  ask: "server.actionPolicy.ask",
  deny: "server.actionPolicy.deny",
} as const satisfies Record<ActionDecision, AppTextKey>;

function quarantinedTools(approvals: readonly McpToolApproval[]): McpToolApproval[] {
  return approvals.filter((entry) => entry.status === "quarantined");
}

function decisionVariant(decision: ActionDecision): "success-light" | "warning-light" | "destructive-light" {
  switch (decision) {
    case "allow":
      return "success-light";
    case "ask":
      return "warning-light";
    case "deny":
      return "destructive-light";
  }
}

export function ActionPolicyPanel(props: ActionPolicyPanelProps) {
  const { t } = useText();
  const reviewStageId = createUniqueId();
  const [scope, setScope] = createSignal<ActionPolicyScope>("server");
  const [targetId, setTargetId] = createSignal("");
  const [category, setCategory] = createSignal<ActionCategory>("shell_destructive");
  const [pattern, setPattern] = createSignal("");
  const [decision, setDecision] = createSignal<ActionDecision>("ask");
  const [requireReviewStage, setRequireReviewStage] = createSignal(false);

  const pendingTools = () => quarantinedTools(props.snapshot?.mcpToolApprovals ?? []);

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    const currentScope = scope();
    void props.onUpsertRule({
      scope: currentScope,
      targetId: currentScope === "agent" ? targetId().trim() || null : null,
      category: category(),
      pattern: pattern().trim() || null,
      decision: decision(),
      requireReviewStage: requireReviewStage(),
    });
    setPattern("");
  };

  return (
    <Show
      when={props.supported}
      fallback={
        <SettingsSection title={t("server.actionPolicy.title")}>
          <Alert tone="neutral">
            <AlertContent>
              <AlertDescription>{t("server.actionPolicy.unsupported")}</AlertDescription>
            </AlertContent>
          </Alert>
        </SettingsSection>
      }
    >
      <SettingsSection title={t("server.actionPolicy.title")}>
        <Show when={pendingTools().length > 0}>
          <Alert tone="warning">
            <AlertContent>
              <AlertDescription>
                {t("server.actionPolicy.quarantinedAlert", { count: pendingTools().length })}
              </AlertDescription>
            </AlertContent>
          </Alert>
          <ItemGroup class="settings-modal-card">
            <For each={pendingTools()}>
              {(tool) => (
                <Item>
                  <ItemContent>
                    <ItemTitle>{`${tool.serverId}: ${tool.toolName}`}</ItemTitle>
                    <ItemDescription>
                      {t("server.actionPolicy.schemaHash", { hash: tool.schemaHash.slice(0, 12) })}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={props.busy}
                      onClick={() =>
                        void props.onReviewMcpTool({
                          serverId: tool.serverId,
                          toolName: tool.toolName,
                          schemaHash: tool.schemaHash,
                          decision: "approved",
                        })
                      }
                    >
                      {t("server.actionPolicy.approve")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={props.busy}
                      onClick={() =>
                        void props.onReviewMcpTool({
                          serverId: tool.serverId,
                          toolName: tool.toolName,
                          schemaHash: tool.schemaHash,
                          decision: "denied",
                        })
                      }
                    >
                      {t("server.actionPolicy.deny")}
                    </Button>
                  </ItemActions>
                </Item>
              )}
            </For>
          </ItemGroup>
        </Show>

        <form onSubmit={handleSubmit}>
          <ItemGroup class="settings-modal-card">
            <Item>
              <ItemContent>
                <ItemTitle>{t("server.actionPolicy.newRuleTitle")}</ItemTitle>
                <ItemDescription>{t("server.actionPolicy.newRuleDescription")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button type="submit" size="sm" variant="default" disabled={props.busy}>
                  {t("server.actionPolicy.saveRule")}
                </Button>
              </ItemActions>
            </Item>
            <Item>
              <ItemContent>
                <ItemTitle>{t("server.actionPolicy.scopeAndCategory")}</ItemTitle>
                <ItemDescription>{t("server.actionPolicy.scopeAndCategoryDescription")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Select<ActionPolicyScope>
                  options={[...SCOPES]}
                  value={scope()}
                  onChange={(value) => {
                    if (value) setScope(value);
                  }}
                  itemComponent={(itemProps) => (
                    <SelectItem item={itemProps.item}>{t(SCOPE_LABEL_KEYS[itemProps.item.rawValue])}</SelectItem>
                  )}
                >
                  <SelectTrigger size="sm" aria-label={t("server.actionPolicy.scope")}>
                    <SelectValue<ActionPolicyScope>>
                      {(state) => t(SCOPE_LABEL_KEYS[state.selectedOption()])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent mount={props.menuMount} />
                </Select>
                <Select<ActionCategory>
                  options={[...ACTION_CATEGORIES]}
                  value={category()}
                  onChange={(value) => {
                    if (value) setCategory(value);
                  }}
                  itemComponent={(itemProps) => (
                    <SelectItem item={itemProps.item}>{t(CATEGORY_LABEL_KEYS[itemProps.item.rawValue])}</SelectItem>
                  )}
                >
                  <SelectTrigger size="sm" aria-label={t("server.actionPolicy.category")}>
                    <SelectValue<ActionCategory>>
                      {(state) => t(CATEGORY_LABEL_KEYS[state.selectedOption()])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent mount={props.menuMount} />
                </Select>
                <Select<ActionDecision>
                  options={[...ACTION_DECISIONS]}
                  value={decision()}
                  onChange={(value) => {
                    if (value) setDecision(value);
                  }}
                  itemComponent={(itemProps) => (
                    <SelectItem item={itemProps.item}>{t(DECISION_LABEL_KEYS[itemProps.item.rawValue])}</SelectItem>
                  )}
                >
                  <SelectTrigger size="sm" aria-label={t("server.actionPolicy.decision")}>
                    <SelectValue<ActionDecision>>
                      {(state) => t(DECISION_LABEL_KEYS[state.selectedOption()])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent mount={props.menuMount} />
                </Select>
              </ItemActions>
            </Item>
            <Item>
              <ItemContent>
                <ItemTitle>{t("server.actionPolicy.targetAndPattern")}</ItemTitle>
                <ItemDescription>{t("server.actionPolicy.targetAndPatternDescription")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Show when={scope() === "agent"}>
                  <Input
                    type="text"
                    size="sm"
                    aria-label={t("server.actionPolicy.agentId")}
                    placeholder={t("server.actionPolicy.agentId")}
                    value={targetId()}
                    onValueChange={setTargetId}
                  />
                </Show>
                <Input
                  type="text"
                  size="sm"
                  aria-label={t("server.actionPolicy.pattern")}
                  placeholder={t("server.actionPolicy.patternPlaceholder")}
                  value={pattern()}
                  onValueChange={setPattern}
                />
                <label for={reviewStageId}>
                  <Checkbox
                    id={reviewStageId}
                    aria-label={t("server.actionPolicy.requireReviewStage")}
                    checked={requireReviewStage()}
                    onChange={(event) => setRequireReviewStage(event.currentTarget.checked)}
                  />
                  <Text as="span" variant="label-sm">
                    {t("server.actionPolicy.reviewStage")}
                  </Text>
                </label>
              </ItemActions>
            </Item>
          </ItemGroup>
        </form>

        <Show when={(props.snapshot?.rules.length ?? 0) > 0}>
          <ItemGroup class="settings-modal-card">
            <For each={props.snapshot?.rules ?? []}>
              {(rule: ActionPolicyRule) => (
                <Item>
                  <ItemContent>
                    <ItemTitle>
                      {`${rule.scope === "server" ? t("server.actionPolicy.scopeServer") : t("server.actionPolicy.agentTarget", { id: rule.targetId ?? "" })} · ${t(CATEGORY_LABEL_KEYS[rule.category])}`}
                    </ItemTitle>
                    <ItemDescription>
                      {rule.pattern
                        ? t("server.actionPolicy.rulePattern", { pattern: rule.pattern })
                        : t("server.actionPolicy.ruleAll")}
                      {rule.requireReviewStage ? t("server.actionPolicy.ruleReviewSuffix") : ""}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Badge variant={decisionVariant(rule.decision)}>{t(DECISION_LABEL_KEYS[rule.decision])}</Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={props.busy}
                      onClick={() => void props.onDeleteRule(rule.id)}
                    >
                      {t("server.actionPolicy.remove")}
                    </Button>
                  </ItemActions>
                </Item>
              )}
            </For>
          </ItemGroup>
        </Show>
      </SettingsSection>
    </Show>
  );
}
