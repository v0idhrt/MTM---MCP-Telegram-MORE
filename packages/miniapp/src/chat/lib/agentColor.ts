const PALETTE = [
  "#5b8def", "#7c5cff", "#ff7a45", "#ff5c8a",
  "#23c197", "#f5a623", "#ff6b6b", "#3fb1d8",
  "#9b59b6", "#2ecc71",
];

export function agentColor(agent: string | null | undefined): string {
  if (!agent || agent === "main") return "#7d8898";
  let h = 0;
  for (let i = 0; i < agent.length; i++) h = (h * 31 + agent.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length]!;
}
