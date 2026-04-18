import type { WorkspaceSummary } from "@mcp-tg/shared";

export function WorkspaceSelector({
  workspaces,
  current,
  onChange,
}: {
  workspaces: WorkspaceSummary[];
  current: string | null;
  onChange: (id: string) => void;
}) {
  if (workspaces.length === 0) {
    return (
      <div style={{ padding: 8, opacity: 0.7 }}>
        Нет зарегистрированных воркспейсов — запусти Claude с `--channels`.
      </div>
    );
  }
  return (
    <select
      value={current ?? ""}
      onChange={(e) => onChange(e.target.value)}
      style={{ padding: 6, width: "100%" }}
    >
      {workspaces.map((w) => (
        <option key={w.id} value={w.id}>
          {w.online ? "🟢" : "⚪"} {w.name} ({w.id})
        </option>
      ))}
    </select>
  );
}
