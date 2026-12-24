import type { EvalRun, EvalSuite } from "@openbot/contracts/ipc";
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
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { For, Show } from "solid-js";

export interface AgentEvalsPanelProps {
  readonly suites: readonly EvalSuite[];
  readonly runs: readonly EvalRun[];
  readonly busy?: boolean;
  readonly onRefresh: () => void | Promise<void>;
  readonly onRunSuite: (suiteId: string) => void | Promise<void>;
}

export function AgentEvalsPanel(props: AgentEvalsPanelProps) {
  const { t } = useText();

  return (
    <SettingsSection title={t("agent.evals.title")} description={t("agent.evals.description")}>
      <div class="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={props.busy} onClick={() => void props.onRefresh()}>
          {t("agent.evals.refresh")}
        </Button>
      </div>

      <Show
        when={props.suites.length > 0}
        fallback={
          <Alert tone="neutral">
            <AlertContent>
              <AlertDescription>{t("agent.evals.emptySuites")}</AlertDescription>
            </AlertContent>
          </Alert>
        }
      >
        <ItemGroup class="settings-modal-card">
          <For each={props.suites}>
            {(suite) => (
              <Item>
                <ItemContent>
                  <ItemTitle>{suite.name}</ItemTitle>
                  <Show when={suite.description.length > 0}>
                    <ItemDescription>{suite.description}</ItemDescription>
                  </Show>
                </ItemContent>
                <ItemActions>
                  <Button
                    size="sm"
                    variant="default"
                    disabled={props.busy}
                    onClick={() => void props.onRunSuite(suite.id)}
                  >
                    {t("agent.evals.run")}
                  </Button>
                </ItemActions>
              </Item>
            )}
          </For>
        </ItemGroup>
      </Show>

      <Show when={props.runs.length > 0}>
        <ItemGroup class="settings-modal-card">
          <For each={props.runs}>
            {(run) => (
              <Item>
                <ItemContent>
                  <ItemTitle>{`${run.candidateProvider} / ${run.candidateModel}`}</ItemTitle>
                  <ItemDescription>
                    {t("agent.evals.runSummary", {
                      passed: run.passedCases,
                      total: run.totalCases,
                      latency: Math.round(run.avgLatencyMs),
                      cost: run.totalCostUsd.toFixed(4),
                    })}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Badge variant={run.passRate === 1 ? "success-light" : "warning-light"}>
                    {`${Math.round(run.passRate * 100)}%`}
                  </Badge>
                </ItemActions>
              </Item>
            )}
          </For>
        </ItemGroup>
      </Show>
    </SettingsSection>
  );
}
