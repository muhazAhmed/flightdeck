import type { Workflow, WorkflowSummary } from '@shared/workflows';
import { http } from '@/lib/http';

export const workflowsApi = {
  list: () => http.get<WorkflowSummary[]>('/api/workflows'),
  read: (id: string) => http.get<Workflow>(`/api/workflows/${id}`),
  create: (name: string, description?: string) => http.post<Workflow>('/api/workflows', { name, description }),
  rename: (id: string, name: string) => http.patch<Workflow>(`/api/workflows/${id}`, { name }),
  remove: (id: string) => http.delete<{ ok: true }>(`/api/workflows/${id}`)
};
