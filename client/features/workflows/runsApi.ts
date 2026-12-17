import type { Run, RunSummary } from '@shared/runs';
import { http } from '@/lib/http';

export const runsApi = {
  list: (workflowId: string) =>
    http.get<{ runs: RunSummary[]; runningId: string | null }>(`/api/workflows/${workflowId}/runs`),
  start: (workflowId: string) => http.post<Run>(`/api/workflows/${workflowId}/runs`, {}),
  read: (workflowId: string, runId: string) => http.get<Run>(`/api/workflows/${workflowId}/runs/${runId}`),
  stop: (workflowId: string, runId: string) =>
    http.post<{ ok: true }>(`/api/workflows/${workflowId}/runs/${runId}/stop`, {}),

  /** The stream is a plain GET, so its URL is all a caller needs — see `useWorkflowRun`. */
  streamUrl: (workflowId: string, runId: string) => `/api/workflows/${workflowId}/runs/${runId}/stream`
};
