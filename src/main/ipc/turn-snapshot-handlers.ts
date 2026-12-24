import {
  decodeTurnRollbackResult,
  decodeTurnSnapshotDiff,
  decodeTurnSnapshotList,
  parseDiffTurnSnapshotInput,
  parseListTurnSnapshotsInput,
  parseTurnRollbackInput,
} from "@openbot/contracts/ipc";
import type { TeamCurrentCapability } from "@openbot/contracts/team-protocol/current";
import { TURN_ROLLBACK_CAPABILITY, TURN_ROLLBACK_ROUTES } from "@openbot/contracts/team-protocol/turn-rollback-v1";
import { Effect } from "effect";
import type { TurnSnapshotService } from "../../backend/agent/turn-snapshot-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler } from "./scoped-handler";

interface TurnSnapshotRemoteServers {
  supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
  request<T>(
    serverId: string,
    path: string,
    decoder: ResponseDecoder<T>,
    init?: RemoteRequestInit,
  ): Effect.Effect<T, RemoteWorkflowError>;
}

export interface TurnSnapshotIpcDependencies {
  turnSnapshots: TurnSnapshotService;
  remoteServers: TurnSnapshotRemoteServers;
}

export function turnSnapshotIpcHandlers({
  turnSnapshots,
  remoteServers,
}: TurnSnapshotIpcDependencies): Pick<IpcGroupHandlers, "turnSnapshots"> {
  function remote<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: unknown): Promise<T> {
    if (!remoteServers.supportsCapability(serverId, TURN_ROLLBACK_CAPABILITY)) {
      throw new Error("This server does not support turn rollback snapshots.");
    }
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  return {
    turnSnapshots: {
      list: scopedHandler(parseListTurnSnapshotsInput, {
        local: (input) => Effect.runPromise(turnSnapshots.listTurnSnapshots(input.agentId)),
        remote: (input, serverId) => remote(serverId, TURN_ROLLBACK_ROUTES.list, decodeTurnSnapshotList, input),
      }),
      diff: scopedHandler(parseDiffTurnSnapshotInput, {
        local: ({ snapshotId }) => Effect.runPromise(turnSnapshots.diffTurnSnapshot(snapshotId)),
        remote: (input, serverId) => remote(serverId, TURN_ROLLBACK_ROUTES.diff, decodeTurnSnapshotDiff, input),
      }),
      rollback: scopedHandler(parseTurnRollbackInput, {
        local: (input) => Effect.runPromise(turnSnapshots.rollbackTurn(input)),
        remote: (input, serverId) => remote(serverId, TURN_ROLLBACK_ROUTES.rollback, decodeTurnRollbackResult, input),
      }),
    },
  };
}
