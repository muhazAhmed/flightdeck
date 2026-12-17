import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { Project } from '@shared/types';
import { detailOf, messageOf } from '@/lib/http';
import { projectsApi } from './api';

interface UseProjects {
  projects: Project[];
  loading: boolean;
  unreachable: boolean;
  reload: () => Promise<void>;
  add: (path: string) => Promise<Project | null>;
  remove: (id: string) => Promise<void>;
}

export function useProjects(): UseProjects {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [unreachable, setUnreachable] = useState(false);

  const reload = useCallback(async () => {
    try {
      setProjects(await projectsApi.list());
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

  const add = useCallback(async (path: string) => {
    try {
      const project = await projectsApi.add(path);
      setProjects((current) => [...current, project]);
      return project;
    } catch (error) {
      toast.error(messageOf(error), { description: detailOf(error) });
      return null;
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    try {
      await projectsApi.remove(id);
      setProjects((current) => current.filter((p) => p.id !== id));
    } catch (error) {
      toast.error(messageOf(error), { description: detailOf(error) });
    }
  }, []);

  return { projects, loading, unreachable, reload, add, remove };
}
