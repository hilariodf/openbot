import {
  BUDGET_PERIODS,
  BUDGET_SCOPES,
  type BudgetPeriod,
  type BudgetScope,
  type FinOpsSnapshot,
  type UpsertBudgetPolicyInput,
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

export interface FinOpsBudgetPanelProps {
  readonly snapshot: FinOpsSnapshot | null;
  readonly supported: boolean;
  readonly busy?: boolean;
  readonly onUpsertBudget: (input: UpsertBudgetPolicyInput) => void | Promise<void>;
  readonly onDeleteBudget: (id: string) => void | Promise<void>;
  readonly onGrantOverride: (id: string, overrideUntil: string | null) => void | Promise<void>;
}

const SCOPE_KEYS = {
  server: "usage.finops.scope.server",
  agent: "usage.finops.scope.agent",
  channel: "usage.finops.scope.channel",
  routine: "usage.finops.scope.routine",
} as const satisfies Record<BudgetScope, AppTextKey>;

const PERIOD_KEYS = {
  daily: "usage.finops.period.daily",
  monthly: "usage.finops.period.monthly",
} as const satisfies Record<BudgetPeriod, AppTextKey>;

export function FinOpsBudgetPanel(props: FinOpsBudgetPanelProps) {
  const { t } = useText();
  const hardStopId = createUniqueId();
  const [scope, setScope] = createSignal<BudgetScope>("server");
  const [targetId, setTargetId] = createSignal("");
  const [period, setPeriod] = createSignal<BudgetPeriod>("daily");
  const [maxUsd, setMaxUsd] = createSignal("25");
  const [hardStop, setHardStop] = createSignal(true);

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    const parsedUsd = Number.parseFloat(maxUsd());
    if (!Number.isFinite(parsedUsd) || parsedUsd < 0) return;
    const currentScope = scope();
    void props.onUpsertBudget({
      scope: currentScope,
      targetId: currentScope === "server" ? null : targetId().trim() || null,
      period: period(),
      maxUsd: parsedUsd,
      maxTokens: null,
      warnRatio: 0.8,
      hardStop: hardStop(),
    });
  };

  return (
    <Show
      when={props.supported}
      fallback={
        <SettingsSection title={t("usage.finops.title")}>
          <Alert tone="neutral">
            <AlertContent>
              <AlertDescription>{t("usage.finops.unsupported")}</AlertDescription>
            </AlertContent>
          </Alert>
        </SettingsSection>
      }
    >
      <SettingsSection title={t("usage.finops.title")}>
        <Show when={(props.snapshot?.alerts.length ?? 0) > 0}>
          <Alert tone="warning">
            <AlertContent>
              <AlertDescription>
                {t("usage.finops.alertsSummary", { count: props.snapshot?.alerts.length ?? 0 })}
              </AlertDescription>
            </AlertContent>
          </Alert>
        </Show>

        <form onSubmit={handleSubmit}>
          <ItemGroup class="settings-modal-card">
            <Item>
              <ItemContent>
                <ItemTitle>{t("usage.finops.newBudgetTitle")}</ItemTitle>
                <ItemDescription>{t("usage.finops.newBudgetDescription")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button type="submit" size="sm" variant="default" disabled={props.busy}>
                  {t("usage.finops.saveBudget")}
                </Button>
              </ItemActions>
            </Item>
            <Item>
              <ItemContent>
                <ItemTitle>{t("usage.finops.limitTitle")}</ItemTitle>
                <ItemDescription>{t("usage.finops.limitDescription")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Select<BudgetScope>
                  options={[...BUDGET_SCOPES]}
                  value={scope()}
                  onChange={(value) => {
                    if (value) setScope(value);
                  }}
                  itemComponent={(itemProps) => (
                    <SelectItem item={itemProps.item}>{t(SCOPE_KEYS[itemProps.item.rawValue])}</SelectItem>
                  )}
                >
                  <SelectTrigger size="sm" aria-label={t("usage.finops.scope")}>
                    <SelectValue<BudgetScope>>{(state) => t(SCOPE_KEYS[state.selectedOption()])}</SelectValue>
                  </SelectTrigger>
                  <SelectContent />
                </Select>
                <Select<BudgetPeriod>
                  options={[...BUDGET_PERIODS]}
                  value={period()}
                  onChange={(value) => {
                    if (value) setPeriod(value);
                  }}
                  itemComponent={(itemProps) => (
                    <SelectItem item={itemProps.item}>{t(PERIOD_KEYS[itemProps.item.rawValue])}</SelectItem>
                  )}
                >
                  <SelectTrigger size="sm" aria-label={t("usage.finops.period")}>
                    <SelectValue<BudgetPeriod>>{(state) => t(PERIOD_KEYS[state.selectedOption()])}</SelectValue>
                  </SelectTrigger>
                  <SelectContent />
                </Select>
                <Show when={scope() !== "server"}>
                  <Input
                    type="text"
                    size="sm"
                    aria-label={t("usage.finops.targetId")}
                    placeholder={t("usage.finops.targetId")}
                    value={targetId()}
                    onValueChange={setTargetId}
                  />
                </Show>
                <Input
                  type="number"
                  size="sm"
                  aria-label={t("usage.finops.maxUsd")}
                  placeholder={t("usage.finops.maxUsd")}
                  value={maxUsd()}
                  onValueChange={setMaxUsd}
                />
                <label for={hardStopId}>
                  <Checkbox
                    id={hardStopId}
                    aria-label={t("usage.finops.hardStop")}
                    checked={hardStop()}
                    onChange={(event) => setHardStop(event.currentTarget.checked)}
                  />
                  <Text as="span" variant="label-sm">
                    {t("usage.finops.hardStop")}
                  </Text>
                </label>
              </ItemActions>
            </Item>
          </ItemGroup>
        </form>

        <Show when={(props.snapshot?.budgets.length ?? 0) > 0}>
          <ItemGroup class="settings-modal-card">
            <For each={props.snapshot?.budgets ?? []}>
              {(budget) => (
                <Item>
                  <ItemContent>
                    <ItemTitle>
                      {`${t(SCOPE_KEYS[budget.scope])}${budget.targetId ? ` · ${budget.targetId}` : ""} · ${t(PERIOD_KEYS[budget.period])}`}
                    </ItemTitle>
                    <ItemDescription>{t("usage.finops.budgetAmount", { amount: budget.maxUsd ?? 0 })}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Badge variant={budget.hardStop ? "warning-light" : "secondary"}>
                      {budget.hardStop ? t("usage.finops.badgeHardStop") : t("usage.finops.badgeAlertOnly")}
                    </Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={props.busy}
                      onClick={() =>
                        void props.onGrantOverride(budget.id, new Date(Date.now() + 60 * 60_000).toISOString())
                      }
                    >
                      {t("usage.finops.overrideHour")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={props.busy}
                      onClick={() => void props.onDeleteBudget(budget.id)}
                    >
                      {t("usage.finops.remove")}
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
