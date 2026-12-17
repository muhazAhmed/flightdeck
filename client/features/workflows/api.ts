import type {
  Workflow,
  WorkflowEdge,
  WorkflowGroup,
  WorkflowStep,
  WorkflowSummary,
  WorkflowTrigger
} from '@shared/workflows';
import { http } from '@/lib/http';

export const workflowsApi = {
  list: () => http.get<WorkflowSummary[]>('/api/workflows'),
  read: (id: string) => http.get<Workflow>(`/api/workflows/${id}`),
  create: (name: string, description?: string) => http.post<Workflow>('/api/workflows', { name, description }),
  rename: (id: string, name: string) => http.patch<Workflow>(`/api/workflows/${id}`, { name }),
  describe: (id: string, description: string) => http.patch<Workflow>(`/api/workflows/${id}`, { description }),
  /** Arm or disarm a workflow's git writes. Its own call: it is not part of the canvas's save, and
   *  it should not be able to ride along on an autosave the user did not think of as arming. */
  setAllowPush: (id: string, allowPush: boolean) => http.patch<Workflow>(`/api/workflows/${id}`, { allowPush }),

  /** The canvas's save: the whole graph, because it is a few kilobytes and a patch protocol is more
   *  to get wrong than the bytes are worth on localhost. */
  saveGraph: (
    id: string,
    graph: { trigger: WorkflowTrigger; steps: WorkflowStep[]; edges: WorkflowEdge[]; groups: WorkflowGroup[] }
  ) => http.patch<Workflow>(`/api/workflows/${id}`, graph),
  remove: (id: string) => http.delete<{ ok: true }>(`/api/workflows/${id}`)
};
