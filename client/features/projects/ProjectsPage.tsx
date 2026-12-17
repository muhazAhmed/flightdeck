import { useState } from 'react';
import { FolderGit2, Plus, Trash2 } from 'lucide-react';
import type { Project } from '@shared/types';
import { Button } from '@/shared/ui/Button';
import { ConfirmDialog, type ConfirmRequest } from '@/shared/ui/ConfirmDialog';
import { IconButton } from '@/shared/ui/IconButton';
import { PageHeader } from '@/shared/ui/PageHeader';
import { AddProjectDialog } from './AddProjectDialog';
import { useProjects } from './useProjects';

export function ProjectsPage() {
  const { projects, loading, unreachable, reload, add, remove } = useProjects();
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  function askRemove(project: Project) {
    setConfirm({
      title: `Remove ${project.name}?`,
      // Said explicitly because "remove" next to a repo reads as "delete".
      description: 'It leaves this list only. The repository and its files stay on disk.',
      files: [project.path],
      confirmLabel: 'Remove',
      onConfirm: () => void remove(project.id)
    });
  }

  const addButton = (
    <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
      <Plus size={13} /> Add project
    </Button>
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-bg-base">
      <PageHeader
        title="Projects"
        subtitle="The local git repositories that workflows and chats can act on."
      >
        {addButton}
      </PageHeader>

      <div className="px-10 pb-12">
        {loading ? (
          <p className="text-[13px] text-text-muted">Loading projects…</p>
        ) : unreachable ? (
          <div className="flex items-center gap-3 text-[13px] text-text-secondary">
            <span>The server could not be reached, so the project list is unavailable.</span>
            <Button variant="ghost" size="sm" onClick={() => void reload()}>
              Retry
            </Button>
          </div>
        ) : projects.length === 0 ? (
          <div className="flex flex-col items-start gap-4 pt-4">
            <p className="text-[13.5px] text-text-secondary">
              No projects yet. Add a git repository to start working on it.
            </p>
            {addButton}
          </div>
        ) : (
          <ul className="flex max-w-3xl flex-col gap-2">
            {projects.map((project) => (
              <li
                key={project.id}
                className="group flex items-center gap-3 rounded-card bg-surface-1 px-4 py-3 shadow-card"
              >
                <FolderGit2 size={16} className="shrink-0 text-text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-text-primary">{project.name}</p>
                  <p className="truncate font-mono text-[12px] text-text-muted" title={project.path}>
                    {project.path}
                  </p>
                </div>
                <div className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                  <IconButton
                    label={`Remove ${project.name}`}
                    icon={<Trash2 size={14} />}
                    onClick={() => askRemove(project)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AddProjectDialog open={adding} onOpenChange={setAdding} onAdd={add} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
