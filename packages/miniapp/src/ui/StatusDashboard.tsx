import type { ChatTheme } from "../lib/theme";
import type { StatusSummary } from "@mcp-tg/shared";
import { StatusCard } from "./StatusCard";

export interface StatusDashboardProps {
  theme: ChatTheme;
  summary: StatusSummary | null;
  onApprovalsClick: () => void;
}

function relTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 30_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

function hostOf(url: string | null): string {
  if (!url) return "—";
  try {
    return new URL(url).host.split(".")[0] ?? url;
  } catch {
    return url;
  }
}

export function StatusDashboard({
  theme,
  summary,
  onApprovalsClick,
}: StatusDashboardProps): JSX.Element {
  const pending = summary?.approvals_pending ?? null;
  const online = summary?.mcp_online ?? false;
  const tunnelChangedRecently =
    summary?.tunnel_started_at != null &&
    Date.now() - summary.tunnel_started_at < 5 * 60_000;

  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        overflowX: "auto",
        padding: "10px 12px",
        borderBottom: `1px solid ${theme.border}`,
      }}
    >
      <StatusCard
        theme={theme}
        label="Approvals"
        value={pending == null ? "—" : String(pending)}
        secondary={pending && pending > 0 ? "ждут решения" : "нет заявок"}
        tone={pending && pending > 0 ? "warn" : "neutral"}
        onClick={pending && pending > 0 ? onApprovalsClick : undefined}
      />
      <StatusCard
        theme={theme}
        label="MCP"
        value={summary == null ? "—" : online ? "online" : "offline"}
        secondary={relTime(summary?.mcp_last_seen)}
        tone={online ? "accent" : "neutral"}
      />
      <StatusCard
        theme={theme}
        label="Tunnel"
        value={summary?.tunnel_provider ?? "—"}
        secondary={hostOf(summary?.tunnel_url ?? null)}
        tone={tunnelChangedRecently ? "accent" : "neutral"}
        onClick={
          summary?.tunnel_url
            ? () => {
                navigator.clipboard?.writeText(summary.tunnel_url!);
              }
            : undefined
        }
      />
      <StatusCard
        theme={theme}
        label="Last activity"
        value={relTime(summary?.last_event_at)}
        secondary={summary == null ? "—" : summary.last_event_at ? "" : "idle"}
      />
      <StatusCard
        theme={theme}
        label="Tools 24h"
        value={summary == null ? "—" : String(summary.tools_24h)}
        secondary="за 24ч"
      />
    </div>
  );
}
