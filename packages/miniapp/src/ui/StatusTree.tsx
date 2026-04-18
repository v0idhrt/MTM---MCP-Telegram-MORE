import type { StatusEventRecord } from "@mcp-tg/shared";

export function StatusTree({ events }: { events: StatusEventRecord[] }) {
  const byAgent = new Map<string, StatusEventRecord[]>();
  for (const e of events) {
    const key = e.agent ?? "main";
    if (!byAgent.has(key)) byAgent.set(key, []);
    byAgent.get(key)!.push(e);
  }
  return (
    <div>
      {Array.from(byAgent.entries()).map(([agent, list]) => (
        <div key={agent} style={{ marginBottom: 16 }}>
          <h3 style={{ margin: "4px 0", fontSize: 14 }}>
            {list[0]?.parent_agent ? `${list[0].parent_agent} → ` : ""}[{agent}]
          </h3>
          {list.slice(0, 20).map((e) => (
            <StatusRow key={e.id} e={e} />
          ))}
        </div>
      ))}
    </div>
  );
}

function StatusRow({ e }: { e: StatusEventRecord }) {
  const icon = phaseIcon(e.phase);
  return (
    <div style={{ display: "flex", gap: 8, padding: "4px 0", fontSize: 13 }}>
      <span>{icon}</span>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 500 }}>{e.title}</div>
        {e.detail && (
          <div style={{ opacity: 0.7, fontSize: 12 }}>{e.detail}</div>
        )}
        {typeof e.progress === "number" && (
          <div
            style={{
              background: "#eee",
              height: 4,
              marginTop: 4,
              borderRadius: 2,
            }}
          >
            <div
              style={{
                width: `${Math.round(e.progress * 100)}%`,
                height: 4,
                background: "#4a8a4a",
              }}
            />
          </div>
        )}
      </div>
      <span style={{ fontSize: 11, opacity: 0.5 }}>
        {new Date(e.created_at).toLocaleTimeString()}
      </span>
    </div>
  );
}

function phaseIcon(p: StatusEventRecord["phase"]): string {
  switch (p) {
    case "start":
      return "▶";
    case "progress":
      return "…";
    case "waiting":
      return "⏸";
    case "done":
      return "✓";
    case "error":
      return "✕";
  }
}
