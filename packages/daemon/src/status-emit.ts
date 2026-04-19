import type { StatusEventInput, StatusEventRecord } from "@mcp-tg/shared";
import type { StatusEventsRepo } from "./db/status-events";
import type { WsHub } from "./ws/hub";

export function emitAutoStatus(
  repo: StatusEventsRepo,
  hub: WsHub,
  workspaceId: string,
  input: StatusEventInput,
): StatusEventRecord {
  const { kind, tags, ...rest } = input;
  const mergedTags = kind ? [`kind:${kind}`, ...(tags ?? [])] : tags;
  const record = repo.insert(workspaceId, { ...rest, tags: mergedTags });
  hub.broadcastStatus(workspaceId, record);
  return record;
}
