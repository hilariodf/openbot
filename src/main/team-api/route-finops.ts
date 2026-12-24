import {
  parseDeleteBudgetPolicyInput,
  parseGrantBudgetOverrideInput,
  parseUpsertBudgetPolicyInput,
  parseUpsertRoutingPolicyInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { FINOPS_BUDGETS_CAPABILITY, FINOPS_BUDGETS_ROUTES } from "@openbot/contracts/team-protocol/finops-budgets-v1";
import type { BudgetEnforcementService } from "../../backend/agent/budget-enforcement";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

function parseBody<T>(parse: (value: unknown) => T, body: DynamicRecord): T {
  try {
    return parse(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid FinOps input.");
  }
}

export async function routeFinOps(
  context: TeamApiRequestContext,
  finops: BudgetEnforcementService | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(FINOPS_BUDGETS_ROUTES).some((path) => path === url.pathname)) {
    return "unmatched";
  }
  if (!finops || !capabilities.has(FINOPS_BUDGETS_CAPABILITY)) {
    throw new HttpError(400, "This host does not support FinOps budgets and routing.");
  }
  requireAdmin(member);
  const body = await readJson(request);

  switch (url.pathname) {
    case FINOPS_BUDGETS_ROUTES.snapshot:
      return json(200, finops.snapshot());
    case FINOPS_BUDGETS_ROUTES.upsertBudget: {
      const input = parseBody(parseUpsertBudgetPolicyInput, body);
      return json(200, finops.upsertBudgetPolicy(input));
    }
    case FINOPS_BUDGETS_ROUTES.deleteBudget: {
      const input = parseBody(parseDeleteBudgetPolicyInput, body);
      return json(200, { deleted: finops.deleteBudgetPolicy(input.id) });
    }
    case FINOPS_BUDGETS_ROUTES.grantOverride: {
      const input = parseBody(parseGrantBudgetOverrideInput, body);
      const updated = finops.grantTemporaryOverride(input);
      if (!updated) throw new HttpError(404, "Budget policy not found.");
      return json(200, updated);
    }
    case FINOPS_BUDGETS_ROUTES.upsertRouting: {
      const input = parseBody(parseUpsertRoutingPolicyInput, body);
      return json(200, finops.upsertRoutingPolicy(input));
    }
    default:
      return "unmatched";
  }
}
