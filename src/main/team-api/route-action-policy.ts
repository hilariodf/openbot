import {
  parseDeleteActionPolicyRuleInput,
  parseReviewMcpToolInput,
  parseUpsertActionPolicyRuleInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { ACTION_POLICY_CAPABILITY, ACTION_POLICY_ROUTES } from "@openbot/contracts/team-protocol/action-policy-v1";
import { Effect } from "effect";
import type { ActionPolicyEngine } from "../../backend/agent/action-policy-engine";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

function parseBody<T>(parse: (value: unknown) => T, body: DynamicRecord): T {
  try {
    return parse(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid action policy input.");
  }
}

export async function routeActionPolicy(
  context: TeamApiRequestContext,
  actionPolicy: ActionPolicyEngine | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(ACTION_POLICY_ROUTES).some((path) => path === url.pathname)) {
    return "unmatched";
  }
  if (!actionPolicy || !capabilities.has(ACTION_POLICY_CAPABILITY)) {
    throw new HttpError(400, "This host does not support granular action policies.");
  }
  requireAdmin(member);
  const body = await readJson(request);

  switch (url.pathname) {
    case ACTION_POLICY_ROUTES.list:
      return json(200, actionPolicy.snapshot());
    case ACTION_POLICY_ROUTES.upsertRule: {
      const input = parseBody(parseUpsertActionPolicyRuleInput, body);
      return json(200, actionPolicy.upsertRule(input));
    }
    case ACTION_POLICY_ROUTES.deleteRule: {
      const input = parseBody(parseDeleteActionPolicyRuleInput, body);
      return json(200, { deleted: actionPolicy.deleteRule(input.id) });
    }
    case ACTION_POLICY_ROUTES.reviewMcpTool: {
      const input = parseBody(parseReviewMcpToolInput, body);
      try {
        const updated = await Effect.runPromise(
          actionPolicy.reviewQuarantinedTool({
            serverId: input.serverId,
            toolName: input.toolName,
            schemaHash: input.schemaHash,
            decision: input.decision,
            reviewedBy: member.id,
          }),
        );
        return json(200, updated);
      } catch (error) {
        throw new HttpError(409, error instanceof Error ? error.message : "Could not review MCP tool.");
      }
    }
    default:
      return "unmatched";
  }
}
