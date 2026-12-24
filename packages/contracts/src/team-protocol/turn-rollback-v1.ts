import { TURN_SNAPSHOT_ENTRY_KINDS, TURN_SNAPSHOT_LIMITS } from "../ipc-turn-snapshots";
import {
  adminRoute,
  boolean,
  count,
  fields,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const TURN_ROLLBACK_CAPABILITY = "turn-rollback-v1";
export const TURN_ROLLBACK_ROUTES = {
  list: "/v1/turn-snapshots",
  diff: "/v1/turn-snapshots/diff",
  rollback: "/v1/turn-snapshots/rollback",
} as const;

const snapshotIdWire = string(TURN_SNAPSHOT_LIMITS.maxIdLength);
const pathWire = string(TURN_SNAPSHOT_LIMITS.maxPathLength);

const summaryWire = fields({
  snapshotId: snapshotIdWire,
  agentId: snapshotIdWire,
  threadId: snapshotIdWire,
  turnId: snapshotIdWire,
  createdAt: string(64),
  finalizedAt: nullable(string(64)),
  modifiedCount: count,
  createdCount: count,
  deletedCount: count,
  totalBytes: count,
});

const entryWire = fields({
  path: pathWire,
  kind: oneOf(...TURN_SNAPSHOT_ENTRY_KINDS),
  beforeHash: nullable(string(128)),
  afterHash: nullable(string(128)),
  sizeBytes: count,
});

const diffWire = fields({
  snapshot: summaryWire,
  entries: list(entryWire, TURN_SNAPSHOT_LIMITS.maxEntriesReturned),
});

const rollbackResultWire = fields({
  status: oneOf("restored", "conflict"),
  restored: list(pathWire, TURN_SNAPSHOT_LIMITS.maxEntriesReturned),
  removed: list(pathWire, TURN_SNAPSHOT_LIMITS.maxEntriesReturned),
  conflicts: list(pathWire, TURN_SNAPSHOT_LIMITS.maxEntriesReturned),
});

export const TURN_ROLLBACK_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    TURN_ROLLBACK_ROUTES.list,
    adminRoute(fields({}, { agentId: snapshotIdWire }), list(summaryWire, TURN_SNAPSHOT_LIMITS.maxSnapshotsReturned)),
  ],
  [TURN_ROLLBACK_ROUTES.diff, adminRoute(fields({ snapshotId: snapshotIdWire }), diffWire)],
  [
    TURN_ROLLBACK_ROUTES.rollback,
    adminRoute(
      fields(
        { snapshotId: snapshotIdWire },
        { paths: list(pathWire, TURN_SNAPSHOT_LIMITS.maxPathsPerCall), force: boolean },
      ),
      rollbackResultWire,
    ),
  ],
]);
