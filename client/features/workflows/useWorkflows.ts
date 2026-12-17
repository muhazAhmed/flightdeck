import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { WorkflowSummary } from '@shared/workflows';
import { detailOf, messageOf } from '@/lib/http';
import { workflowsApi } from './api';

interface UseWorkflows {
  workflows: WorkflowSummary[];
  loading: boolean;
  /** The server could not be reached or refused — distinct from "there are none yet", which is a
   *  perfectly good state and must not look like an error. */
  unreachable: boolean;
  reload: () => Promise<void>;
  create: (name: string, description?: string) => Promise<WorkflowSummary | null>;
  remove: (id: string) => Promise<void>;
}

export function useWorkflows(): UseWorkflows {
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [unreachable, setUnreachable] = useState(false);

  const reload = useCallback(async () => {
    try {
      setWorkflows(await workflowsApi.list());
      setUnreachable(false);
    } catch (error) {
      setUnreachable(true);
      toast.error(messageOf(error), { description: detailOf(error) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const create = useCallback(
    async (name: string, description?: string) => {
      try {
        const workflow = await workflowsApi.create(name, description);
        await reload();
        return {
          id: workflow.id,
          name: workflow.name,
          description: workflow.description,
          stepCount: workflow.steps.length,
          trigger: workflow.trigger.kind,
          updatedAt: workflow.updatedAt
        };
      } catch (error) {
        toast.error(messageOf(error), { description: detailOf(error) });
        return null;
      }
    },
    [reload]
  );

  const remove = useCallback(
    async (id: string) => {
      try {
        await workflowsApi.remove(id);
        await reload();
      } catch (error) {
        toast.error(messageOf(error), { description: detailOf(error) });
      }
    },
    [reload]
  );

  return { workflows, loading, unreachable, reload, create, remove };
}
