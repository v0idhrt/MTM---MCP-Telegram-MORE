export type StatusPhase = "start" | "progress" | "waiting" | "done" | "error";

export interface StatusEventInput {
  phase: StatusPhase;
  title: string;
  detail?: string;
  progress?: number;          // 0..1
  tags?: string[];
  correlation_id?: string;
  agent?: string;             // default "main"
  parent_agent?: string;
}

export interface StatusEventRecord extends StatusEventInput {
  id: number;
  workspace_id: string;
  agent: string;              // резолвится в "main" при сохранении
  created_at: number;         // epoch ms
}
