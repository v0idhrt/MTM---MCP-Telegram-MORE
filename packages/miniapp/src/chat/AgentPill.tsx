import { agentColor } from "./lib/agentColor";

export function AgentPill({ agent }: { agent: string | null | undefined }) {
  if (!agent || agent === "main") return null;
  const color = agentColor(agent);
  return (
    <span
      style={{
        display: "inline-block",
        background: color,
        color: "white",
        fontSize: 10,
        padding: "1px 6px",
        borderRadius: 6,
        marginRight: 6,
        verticalAlign: "middle",
        fontWeight: 600,
        letterSpacing: 0.2,
      }}
    >
      {agent}
    </span>
  );
}
