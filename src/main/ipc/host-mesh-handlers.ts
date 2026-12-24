import {
  parseAssignAgentHostInput,
  parseCreatePairingTicketInput,
  parsePairMeshPeerInput,
  parseRemoveMeshPeerInput,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { LocalOnlyAuthService } from "../local-only-auth";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

export interface HostMeshIpcDependencies {
  hostMesh: LocalOnlyAuthService;
}

export function hostMeshIpcHandlers({ hostMesh }: HostMeshIpcDependencies): Pick<IpcGroupHandlers, "hostMesh"> {
  return {
    hostMesh: {
      getLocalIdentity: scopedQueryHandler({
        local: () => Effect.runPromise(hostMesh.createLocalHostIdentity()),
        remote: () => {
          throw new Error("Local host identity is only available on this host.");
        },
      }),
      createPairingTicket: scopedHandler(parseCreatePairingTicketInput, {
        local: ({ endpointUrl }) => Effect.runPromise(hostMesh.createPairingTicket(endpointUrl)),
        remote: () => {
          throw new Error("Pairing tickets must be generated on the target host.");
        },
      }),
      pairPeer: scopedHandler(parsePairMeshPeerInput, {
        local: (input) =>
          Effect.runPromise(
            hostMesh.redeemPairingTicket({
              ticketToken: input.ticketToken,
              clientPublicKey: input.clientPublicKey,
              label: input.label,
            }),
          ),
        remote: () => {
          throw new Error("Peer pairing must be handled by the local host.");
        },
      }),
      listPeers: scopedQueryHandler({
        local: () => hostMesh.listPeers(),
        remote: () => [],
      }),
      removePeer: scopedHandler(parseRemoveMeshPeerInput, {
        local: ({ peerId }) => ({ removed: hostMesh.removePeer(peerId) }),
        remote: () => ({ removed: false }),
      }),
      assignAgentHost: scopedHandler(parseAssignAgentHostInput, {
        local: ({ agentId, hostId }) => hostMesh.assignAgentHost(agentId, hostId),
        remote: () => {
          throw new Error("Agent host assignment is managed on the local host.");
        },
      }),
    },
  };
}
