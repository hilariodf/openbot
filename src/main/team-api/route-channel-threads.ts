import {
  CHANNEL_CHATS_CAPABILITY,
  type ChannelSideThread,
  canAdministerServer,
  parseChannelThreadCommand,
  type TeamRole,
} from "@openbot/contracts/ipc";
import {
  CHANNEL_THREADS_CAPABILITY,
  CHANNEL_THREADS_ROUTES,
} from "@openbot/contracts/team-protocol/channel-threads-v1";
import { sourceText } from "@openbot/i18n/source";
import type { ChannelService } from "../../backend/channel-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";
import { channelVisible, requireVisibleChannel } from "./route-channels";

export async function routeChannelThreads(
  context: TeamApiRequestContext,
  channels: ChannelService | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !Object.values(CHANNEL_THREADS_ROUTES).some((path) => path === url.pathname))
    return "unmatched";
  if (!channels || !capabilities.has(CHANNEL_CHATS_CAPABILITY) || !capabilities.has(CHANNEL_THREADS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.channelsUnsupported"));
  const body = await readJson(request);
  if (url.pathname === CHANNEL_THREADS_ROUTES.list)
    return json(200, { threads: visibleChannelThreads(channels, member, hiddenAgentIds) });
  const command = threadCommand(body);
  requireVisibleChannel(
    channels,
    command.type === "create" ? command.channelId : command.threadId,
    canAdministerServer(member.role) ? new Set() : hiddenAgentIds,
  );
  if (command.type === "delete" && !canAdministerServer(member.role))
    throw new HttpError(403, sourceText("error.team.membersCannotDeleteChannels"));
  await runCauseEffect(channels.threadCommand(command, { id: member.id, name: member.name ?? "Team member" }));
  return json(200, {});
}

function threadCommand(body: unknown) {
  try {
    return parseChannelThreadCommand(body);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid channel thread command.");
  }
}

export function visibleChannelThreads(
  channels: Pick<ChannelService, "store">,
  member: { id: string; role: TeamRole | null },
  hiddenAgentIds: ReadonlySet<string>,
): ChannelSideThread[] {
  const hidden: ReadonlySet<string> = canAdministerServer(member.role) ? new Set() : hiddenAgentIds;
  return channels.store
    .sideThreads(member.id, false, hidden)
    .filter((thread) => channelVisible(channels, thread.parentChannelId, hidden))
    .map((thread) => {
      const author = thread.lastMessage?.author;
      return author?.kind === "agent" && hidden.has(author.id)
        ? { ...thread, lastMessage: channels.store.latestPreviewWithoutAgents(thread.id, hidden) }
        : thread;
    });
}
