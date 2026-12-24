import type { ActionCategory, AgentApproval, ApprovalAutomationPreference } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { ActionEvaluationResult, ActionPolicyEvaluator } from "./action-policy-engine";

export interface ApprovalAutomationPolicy {
  autoApproves(agentId: string): boolean;
  set(input: {
    agentId: string;
    autoApprove: false;
  }): Effect.Effect<ApprovalAutomationPreference, { readonly cause: unknown }>;
}

export const NO_APPROVAL_AUTOMATION: ApprovalAutomationPolicy = {
  autoApproves: () => false,
  set: () => Effect.succeed({ defaultAutoApprove: false, autoApproveOverrides: {} }),
};

export function shouldAutoApprove(policy: ApprovalAutomationPolicy, approval: Pick<AgentApproval, "agentId">): boolean {
  return policy.autoApproves(approval.agentId);
}

export function evaluateApprovalPolicyDecision(
  automation: ApprovalAutomationPolicy,
  actionPolicy: ActionPolicyEvaluator | undefined,
  input: {
    agentId: string;
    category: ActionCategory;
    subject: string;
    mcpServerId?: string;
    mcpToolName?: string;
    mcpSchemaHash?: string;
  },
): ActionEvaluationResult {
  if (!actionPolicy) {
    return {
      decision: automation.autoApproves(input.agentId) ? "allow" : "ask",
      reason: "approval-automation",
      requireReviewStage: false,
      quarantined: false,
    };
  }
  const result = actionPolicy.evaluateSync(input);
  if (result.decision === "deny" || result.decision === "ask") return result;
  return automation.autoApproves(input.agentId)
    ? result
    : { ...result, decision: "ask", reason: `${result.reason}; manual-approval-required` };
}
