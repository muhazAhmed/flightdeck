import { useState } from 'react';
import { Clock, Globe, MousePointerClick, Plus, Trash2, Workflow as WorkflowIcon } from 'lucide-react';
import type { TriggerKind, WorkflowSummary } from '@shared/workflows';
import { Button } from '@/shared/ui/Button';
import { ConfirmDialog, type ConfirmRequest } from '@/shared/ui/ConfirmDialog';
import { IconButton } from '@/shared/ui/IconButton';
import { PageHeader } from '@/shared/ui/PageHeader';
import { useWorkspace } from '@/store/workspace';
import { NewWorkflowDialog } from './NewWorkflowDialog';
import { WorkflowEditor } from './editor/WorkflowEditor';
import { useWorkflows } from './useWorkflows';

/** The trigger, said in a word and an icon. Never colour alone — a chip has to read in grayscale. */
const TRIGGERS: Record<TriggerKind, { label: string; Icon: typeof Clock }> = {
  manual: { label: 'Manual', Icon: MousePointerClick },
  webhook: { label: 'Webhook', Icon: Globe },
  schedule: { label: 'Schedule', Icon: Clock }
};

function when(iso: string): string {
  const then = new Date(iso).getTime();
  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function WorkflowsPage() {
  const { workflows, loading, unreachable, reload, create, remove } = useWorkflows();
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const openId = useWorkspace((s) => s.selectedWorkflowId);
  const open = useWorkspace((s) => s.selectWorkflow);

  // The editor replaces the list rather than sitting beside it: a canvas wants the whole window,
  // and the list is one keystroke away.
  // Re-read on the way back: the editor has been saving behind the list's back, so its step counts
  // and timestamps are stale by the time anyone sees them again.
  if (openId) {
    return (
      <WorkflowEditor
        workflowId={openId}
        onBack={() => {
          open(null);
          void reload();
        }}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Workflows" subtitle="Graphs you draw once and run on your own repositories.">
        <Button variant="primary" onClick={() => setCreating(true)}>
          <Plus className="size-4" strokeWidth={2} />
          New workflow
        </Button>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-10 pb-10">
        {loading ? <p className="text-[13px] text-text-muted">Loading…</p> : null}

        {!loading && unreachable ? (
          <div className="rounded-card border border-border-subtle bg-surface-1 p-6 shadow-card">
            <p className="text-[13px] text-text-primary">Could not read your workflows.</p>
            <p className="mt-1 text-[13px] text-text-muted">
              The Flight Deck server did not answer. Nothing has been lost — the files are on disk.
            </p>
            <Button className="mt-4" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : null}

        {!loading && !unreachable && workflows.length === 0 ? <EmptyState onNew={() => setCreating(true)} /> : null}

        {workflows.length > 0 ? (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
            {workflows.map((workflow) => (
              <WorkflowCard
                key={workflow.id}
                workflow={workflow}
                onOpen={() => open(workflow.id)}
                onDelete={() =>
                  setConfirm({
                    title: `Delete ${workflow.name}?`,
                    description: 'The workflow file is removed from disk. This cannot be undone.',
                    files: [`${workflow.name} — ${workflow.stepCount} step${workflow.stepCount === 1 ? '' : 's'}`],
                    confirmLabel: 'Delete workflow',
                    tone: 'danger',
                    onConfirm: () => void remove(workflow.id)
                  })
                }
              />
            ))}
          </ul>
        ) : null}
      </div>

      <NewWorkflowDialog
        open={creating}
        onOpenChange={setCreating}
        // Straight into the canvas: a workflow you have just named is one you want to draw.
        onCreate={async (name, description) => {
          const created = await create(name, description);
          if (created) open(created.id);
          return created;
        }}
      />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function WorkflowCard({
  workflow,
  onOpen,
  onDelete
}: {
  workflow: WorkflowSummary;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const trigger = TRIGGERS[workflow.trigger];
  return (
    <li className="group relative rounded-card border border-border-subtle bg-surface-1 p-4 shadow-card transition-shadow duration-(--duration-fast) hover:shadow-raise focus-within:border-accent-bright">
      {/* The whole card opens it. A button stretched behind the content rather than wrapped around
          it, because a button inside a button is invalid and the delete control lives in here too. */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${workflow.name}`}
        className="absolute inset-0 z-0 rounded-card focus:outline-none"
      />
      <div className="relative z-10 flex items-start justify-between gap-3">
        <h2 className="pointer-events-none truncate text-[14px] font-medium tracking-[-0.01em] text-text-primary">
          {workflow.name}
        </h2>
        <IconButton
          label={`Delete ${workflow.name}`}
          icon={<Trash2 className="size-4" strokeWidth={1.75} />}
          tone="danger"
          revealOnGroupHover
          onClick={onDelete}
        />
      </div>
      <p className="pointer-events-none relative z-10 mt-1 line-clamp-2 min-h-[2lh] text-[12.5px] text-text-muted">
        {workflow.description || 'No description.'}
      </p>
      <div className="pointer-events-none relative z-10 mt-4 flex items-center gap-2 text-[11.5px] text-text-muted">
        <span className="inline-flex items-center gap-1 rounded-chip bg-surface-2 px-1.5 py-0.5">
          <trigger.Icon className="size-3" strokeWidth={2} />
          {trigger.label}
        </span>
        <span className="tabular">
          {workflow.stepCount} step{workflow.stepCount === 1 ? '' : 's'}
        </span>
        <span aria-hidden>·</span>
        <span>Edited {when(workflow.updatedAt)}</span>
      </div>
    </li>
  );
}

/**
 * The first thing anyone sees, so it says what a workflow is rather than apologising for an empty
 * list. No fake sample rows: a canvas you cannot open yet is better admitted than mocked.
 */
function EmptyState({ onNew }: { onNew: () => void }) {
  return (
    <div className="mx-auto mt-10 max-w-[560px] rounded-card border border-border-subtle bg-surface-1 px-8 py-10 text-center shadow-card">
      <div className="mx-auto grid size-11 place-items-center rounded-card bg-accent-subtle text-accent-bright">
        <WorkflowIcon className="size-5" strokeWidth={1.75} />
      </div>
      <h2 className="mt-4 text-[15px] font-semibold tracking-[-0.01em] text-text-primary">No workflows yet</h2>
      <p className="mx-auto mt-2 max-w-[46ch] text-[13px] text-text-muted">
        A workflow is a graph: something starts it, then steps run against the repositories you have imported —
        a Claude session, an API call, a condition — and it reports back when it is done.
      </p>
      <Button variant="primary" className="mt-6" onClick={onNew}>
        <Plus className="size-4" strokeWidth={2} />
        New workflow
      </Button>
    </div>
  );
}
