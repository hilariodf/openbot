import {
  parseDiffTurnSnapshotInput,
  parseListTurnSnapshotsInput,
  parseTurnRollbackInput,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { TURN_ROLLBACK_CAPABILITY, TURN_ROLLBACK_ROUTES } from "@openbot/contracts/team-protocol/turn-rollback-v1";
import { Effect } from "effect";
import type { TurnSnapshotService } from "../../backend/agent/turn-snapshot-service";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

function parseBody<T>(parse: (value: unknown) => T, body: DynamicRecord): T {
  try {
    return parse(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid turn snapshot input.");
  }
}

export async function routeTurnRollback(
  context: TeamApiRequestContext,
  turnSnapshots: TurnSnapshotService | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(TURN_ROLLBACK_ROUTES).some((path) => path === url.pathname)) {
    return "unmatched";
  }
  if (!turnSnapshots || !capabilities.has(TURN_ROLLBACK_CAPABILITY)) {
    throw new HttpError(400, "This host does not support turn rollback snapshots.");
  }
  requireAdmin(member);
  const body = await readJson(request);

  switch (url.pathname) {
    case TURN_ROLLBACK_ROUTES.list: {
      const input = parseBody(parseListTurnSnapshotsInput, body);
      const list = await Effect.runPromise(turnSnapshots.listTurnSnapshots(input.agentId));
      return json(200, list);
    }
    case TURN_ROLLBACK_ROUTES.diff: {
      const input = parseBody(parseDiffTurnSnapshotInput, body);
      try {
        const diff = await Effect.runPromise(turnSnapshots.diffTurnSnapshot(input.snapshotId));
        return json(200, diff);
      } catch (error) {
        throw new HttpError(404, error instanceof Error ? error.message : "Snapshot not found.");
      }
    }
    case TURN_ROLLBACK_ROUTES.rollback: {
      const input = parseBody(parseTurnRollbackInput, body);
      try {
        const result = await Effect.runPromise(turnSnapshots.rollbackTurn(input));
        return json(200, result);
      } catch (error) {
        throw new HttpError(409, error instanceof Error ? error.message : "Could not roll back turn.");
      }
    }
    default:
      return "unmatched";
  }
}
