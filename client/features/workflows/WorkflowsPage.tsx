import { useMemo, useState } from 'react';
import { LayoutGrid, List, Plus, Search, Trash2, Workflow as WorkflowIcon } from 'lucide-react';
import { TRIGGER_KINDS, type TriggerKind, type WorkflowSummary } from '@shared/workflows';
import { cn } from '@/lib/cn';
import { Button } from '@/shared/ui/Button';
import { ConfirmDialog, type ConfirmRequest } from '@/shared/ui/ConfirmDialog';
import { IconButton } from '@/shared/ui/IconButton';
import { PageHeader } from '@/shared/ui/PageHeader';
import { useWorkspace } from '@/store/workspace';
import { NewWorkflowDialog } from './NewWorkflowDialog';
import { TRIGGER_STYLE } from './kinds';
import { WorkflowEditor } from './editor/WorkflowEditor';
import { useWorkflows } from './useWorkflows';

type Layout = 'grid' | 'list';
type Filter = TriggerKind | 'all';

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
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [layout, setLayout] = useState<Layout>('grid');
  const openId = useWorkspace((s) => s.selectedWorkflowId);
  const open = useWorkspace((s) => s.selectWorkflow);

  // Counts come from the whole list, not the filtered one: a chip that says how many there are has
  // to keep saying it after you have clicked another chip.
  const counts = useMemo(() => {
    const tally = { manual: 0, webhook: 0, schedule: 0 } as Record<TriggerKind, number>;
    for (const w of workflows) tally[w.trigger] += 1;
    return tally;
  }, [workflows]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return workflows.filter(
      (w) =>
        (filter === 'all' || w.trigger === filter) &&
        (!needle || w.name.toLowerCase().includes(needle) || (w.description ?? '').toLowerCase().includes(needle))
    );
  }, [workflows, query, filter]);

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

      {/* The toolbar only appears once there is something to sort through. On one workflow it would
          be three controls above a single card. */}
      {workflows.length > 1 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-10 pb-4">
          <label className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-text-muted" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search workflows…"
              aria-label="Search workflows"
              className="h-8 w-[220px] rounded-control border border-border-subtle bg-surface-1 pr-2.5 pl-8 text-[12.5px] text-text-primary placeholder:text-text-muted focus:border-accent-bright focus:outline-none"
            />
          </label>

          <div className="flex items-center gap-1.5">
            <Chip label="All" count={workflows.length} active={filter === 'all'} onClick={() => setFilter('all')} />
            {TRIGGER_KINDS.filter((kind) => counts[kind] > 0).map((kind) => (
              <Chip
                key={kind}
                label={TRIGGER_STYLE[kind].label}
                count={counts[kind]}
                active={filter === kind}
                onClick={() => setFilter(filter === kind ? 'all' : kind)}
              />
            ))}
          </div>

          <div className="ml-auto flex items-center gap-0.5 rounded-control border border-border-subtle bg-surface-1 p-0.5">
            {([['grid', LayoutGrid, 'Grid'], ['list', List, 'List']] as const).map(([value, Icon, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setLayout(value)}
                aria-pressed={layout === value}
                aria-label={`${label} view`}
                title={`${label} view`}
                className={cn(
                  'grid size-6 place-items-center rounded-chip transition-colors duration-(--duration-fast)',
                  layout === value ? 'bg-accent-subtle text-accent-bright' : 'text-text-muted hover:text-text-primary'
                )}
              >
                <Icon className="size-3.5" strokeWidth={2} />
              </button>
            ))}
          </div>
        </div>
      ) : null}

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

        {workflows.length > 0 && shown.length === 0 ? (
          <p className="text-[13px] text-text-muted">
            No workflow matches {query.trim() ? `“${query.trim()}”` : 'that filter'}.
          </p>
        ) : null}

        {shown.length > 0 ? (
          <ul
            className={cn(
              'gap-3',
              layout === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))]' : 'flex flex-col gap-2'
            )}
          >
            {shown.map((workflow) => (
              <WorkflowCard
                key={workflow.id}
                workflow={workflow}
                layout={layout}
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

/** One filter chip. The count is part of the label, so the row doubles as a census of the list. */
function Chip({
  label,
  count,
  active,
  onClick
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-chip border px-2.5 text-[12.5px] transition-colors duration-(--duration-fast)',
        active
          ? 'border-accent-bright bg-accent-subtle font-medium text-accent-bright'
          : 'border-border-subtle bg-surface-1 text-text-secondary hover:bg-surface-2 hover:text-text-primary'
      )}
    >
      {label}
      <span className={cn('tabular text-[11.5px]', active ? 'text-accent-bright/70' : 'text-text-muted')}>{count}</span>
    </button>
  );
}

function WorkflowCard({
  workflow,
  layout,
  onOpen,
  onDelete
}: {
  workflow: WorkflowSummary;
  layout: Layout;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const { icon: Icon, label, tile } = TRIGGER_STYLE[workflow.trigger];
  const row = layout === 'list';

  const meta = (
    <div className="pointer-events-none flex items-center gap-2 text-[11.5px] text-text-muted">
      <span className="inline-flex items-center gap-1 rounded-chip bg-surface-2 px-1.5 py-0.5">
        <Icon className="size-3" strokeWidth={2} />
        {label}
      </span>
      <span className="tabular">
        {workflow.stepCount} step{workflow.stepCount === 1 ? '' : 's'}
      </span>
      <span aria-hidden>·</span>
      <span>Edited {when(workflow.updatedAt)}</span>
    </div>
  );

  return (
    <li
      className={cn(
        'group relative rounded-card border border-border-subtle bg-surface-1 shadow-card transition-[box-shadow,border-color] duration-(--duration-fast) hover:border-border hover:shadow-raise focus-within:border-accent-bright',
        row ? 'flex items-center gap-3 px-4 py-3' : 'p-4'
      )}
    >
      {/* The whole card opens it. A button stretched behind the content rather than wrapped around
          it, because a button inside a button is invalid and the delete control lives in here too. */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${workflow.name}`}
        className="absolute inset-0 z-0 rounded-card focus:outline-none"
      />

      {/* The tile is the trigger, in the trigger's own colour: how a workflow starts is the first
          thing you want to know about it, and it is what the chips above filter on. */}
      <span
        className={cn(
          'pointer-events-none relative z-10 grid shrink-0 place-items-center rounded-control',
          tile,
          row ? 'size-8' : 'size-9'
        )}
      >
        <Icon className={row ? 'size-4' : 'size-[18px]'} strokeWidth={2} aria-hidden />
      </span>

      {/* Transparent to the pointer so the open-button behind it still gets the click; the delete
          control inside opts back in. */}
      <div className={cn('pointer-events-none relative z-10 min-w-0', row ? 'flex-1' : 'mt-3')}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="pointer-events-none truncate text-[14px] font-medium tracking-[-0.01em] text-text-primary">
            {workflow.name}
          </h2>
          {row ? null : (
            <IconButton
              label={`Delete ${workflow.name}`}
              icon={<Trash2 className="size-4" strokeWidth={1.75} />}
              tone="danger"
              revealOnGroupHover
              className="pointer-events-auto"
              onClick={onDelete}
            />
          )}
        </div>
        <p
          className={cn(
            'pointer-events-none mt-0.5 text-[12.5px] text-text-muted',
            row ? 'truncate' : 'line-clamp-2 min-h-[2lh]'
          )}
        >
          {workflow.description || 'No description.'}
        </p>
        {row ? null : <div className="mt-4">{meta}</div>}
      </div>

      {row ? (
        <>
          <div className="pointer-events-none relative z-10 hidden shrink-0 sm:block">{meta}</div>
          <IconButton
            label={`Delete ${workflow.name}`}
            icon={<Trash2 className="size-4" strokeWidth={1.75} />}
            tone="danger"
            revealOnGroupHover
            className="relative z-10"
            onClick={onDelete}
          />
        </>
      ) : null}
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
