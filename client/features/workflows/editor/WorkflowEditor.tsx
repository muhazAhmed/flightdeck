import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Code2, ListChecks, Play, Redo2, Undo2 } from 'lucide-react';
import type { RunStepStatus } from '@shared/runs';
import { WORKFLOW_LIMITS, type BranchOutput, type StepKind, type StepPosition, type WorkflowTrigger } from '@shared/workflows';
import { useProjects } from '@/features/projects/useProjects';
import { Button } from '@/shared/ui/Button';
import { ConfirmDialog, type ConfirmRequest } from '@/shared/ui/ConfirmDialog';
import { IconButton } from '@/shared/ui/IconButton';
import { workflowsApi } from '../api';
import { Canvas } from './Canvas';
import { WorkflowJsonDialog } from './WorkflowJsonDialog';
import { WorkflowMenu } from './WorkflowMenu';
import { Inspector } from './Inspector';
import { RunPanel } from './RunPanel';
import { StepPalette } from './StepPalette';
import { useWorkflowRun } from './useWorkflowRun';
import {
  NODE_WIDTH,
  TRIGGER_SIZE,
  canvasToScreen,
  nodeHeight,
  snap,
  DEFAULT_VIEWPORT,
  type Viewport
} from './geometry';
import {
  addGroup,
  addStep,
  connect,
  connectionProblem,
  createGroup,
  createStep,
  disconnect,
  graphWarnings,
  moveStep,
  removeGroup,
  removeStep,
  renameGroup,
  renameStep,
  setGroupCollapsed,
  setStepGroup,
  updateConfig,
  updateTrigger
} from './graph';
import { useWorkflowEditor, type SaveState } from './useWorkflowEditor';

/** Gaps between automatically placed nodes, in canvas units. */
const COLUMN_GAP = 96;
const ROW_GAP = 40;

/** The palette floats over the left of the canvas, so a new step must not land under it. */
const PALETTE_INSET = 300;
/**
 * The inspector does not float — it takes its width out of the canvas when it opens. Adding a step
 * opens it, so a step added while it is shut must allow for the canvas about to narrow by this much.
 */
const INSPECTOR_WIDTH = 340;
const EDGE_MARGIN = 32;

interface WorkflowEditorProps {
  workflowId: string;
  onBack: () => void;
}

/**
 * The editor: a header, a canvas, and an inspector for whatever is selected.
 *
 * This component owns the viewport rather than the canvas, so that "add a step" can mean "put it
 * where the user is looking" — the palette is outside the canvas and would otherwise have no idea
 * where that is.
 */
export function WorkflowEditor({ workflowId, onBack }: WorkflowEditorProps) {
  const editor = useWorkflowEditor(workflowId);
  const { graph, workflow, selection, apply, commit, select } = editor;
  const { projects } = useProjects();

  const [viewport, setViewport] = useState<Viewport>(DEFAULT_VIEWPORT);
  const [size, setSize] = useState({ width: 1200, height: 800 });
  const run = useWorkflowRun(workflowId);
  const [showRun, setShowRun] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const warnings = useMemo(() => (graph ? graphWarnings(graph) : []), [graph]);

  /**
   * How each node did, for the canvas to draw on itself.
   *
   * Last pass wins: a step a loop reached twice should show how it ended, not how it started.
   */
  const stepStatuses = useMemo(() => {
    const statuses: Record<string, RunStepStatus> = {};
    for (const step of run.run?.steps ?? []) statuses[step.stepId] = step.status;
    return statuses;
  }, [run.run]);

  // Watching a run means watching the canvas, so the panel opens itself when one is already going —
  // and when anything other than this page started one, because a run nobody here asked for is
  // exactly the thing you want to be shown rather than left to find. A later one is a new run id,
  // so closing the panel holds until then.
  useEffect(() => {
    const elsewhere = run.run?.startedBy === 'webhook' || run.run?.startedBy === 'schedule';
    if (run.running || elsewhere) setShowRun(true);
  }, [run.running, run.run?.id, run.run?.startedBy]);

  /**
   * Where a new step lands: a fresh column to the right of whatever is furthest right, so a graph
   * built from the palette reads left to right without the user dragging anything. Placing it at
   * the middle of the viewport instead looked tidy until the second step, which then landed on top
   * of the first or underneath one of the floating panels.
   */
  const addStepOfKind = useCallback(
    (kind: StepKind) => {
      if (!graph) return;
      const height = nodeHeight(kind);
      const boxes = [
        {
          x: graph.trigger.position.x,
          y: graph.trigger.position.y,
          w: TRIGGER_SIZE.width,
          h: TRIGGER_SIZE.height
        },
        ...graph.steps.map((step) => ({
          x: step.position.x,
          y: step.position.y,
          w: NODE_WIDTH,
          h: nodeHeight(step.kind)
        }))
      ];
      const anchor = boxes.reduce((furthest, box) => (box.x + box.w > furthest.x + furthest.w ? box : furthest));
      let position: StepPosition = {
        x: snap(anchor.x + anchor.w + COLUMN_GAP),
        y: snap(anchor.y + (anchor.h - height) / 2)
      };
      // A branch's two sides share a column, so stack downwards rather than overlap.
      while (boxes.some((box) => box.x === position.x && position.y < box.y + box.h && box.y < position.y + height)) {
        position = { x: position.x, y: snap(position.y + height + ROW_GAP) };
      }

      const step = createStep(kind, position, graph.steps);
      apply((current) => addStep(current, step));
      select({ kind: 'step', id: step.id });

      // Follow the new step if it would appear off-screen or under the palette, moving as little as
      // possible so the steps it was added after stay in view.
      const topLeft = canvasToScreen(position, viewport);
      const rightEdge = topLeft.x + NODE_WIDTH * viewport.zoom;
      const bottomEdge = topLeft.y + height * viewport.zoom;
      const rightLimit = size.width - (selection ? 0 : INSPECTOR_WIDTH) - EDGE_MARGIN;
      let dx = 0;
      let dy = 0;
      if (rightEdge > rightLimit) dx = rightLimit - rightEdge;
      if (topLeft.x + dx < PALETTE_INSET) dx = PALETTE_INSET - topLeft.x;
      if (bottomEdge > size.height - EDGE_MARGIN) dy = size.height - EDGE_MARGIN - bottomEdge;
      if (topLeft.y + dy < EDGE_MARGIN) dy = EDGE_MARGIN - topLeft.y;
      if (dx !== 0 || dy !== 0) {
        setViewport((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
      }
    },
    [graph, size, viewport, selection, apply, select]
  );

  /** Box the selected step in a new group; further members come from each step's Group field. */
  const groupSelectedStep = useCallback(() => {
    if (!graph || selection?.kind !== 'step') return;
    const group = createGroup(`Group ${graph.groups.length + 1}`);
    // One undo step, not two: adding the group and filling it are one gesture to the user.
    apply((current) => {
      const next = addGroup(current, group);
      return next === current ? current : setStepGroup(next, selection.id, group.id);
    });
  }, [graph, selection, apply]);

  const deleteSelection = useCallback(() => {
    if (!selection) return;
    if (selection.kind === 'step') apply((current) => removeStep(current, selection.id));
    if (selection.kind === 'edge') apply((current) => disconnect(current, selection.id));
    // The trigger is not deletable: every graph starts somewhere.
    if (selection.kind !== 'trigger') select(null);
  }, [selection, apply, select]);

  // Canvas keys. Bound on the window rather than the canvas element so they work after a click on
  // the inspector, but ignored while a field has focus — Backspace in a prompt means backspace.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable === true;
      if (typing) return;

      if ((event.key === 'Delete' || event.key === 'Backspace') && selection) {
        event.preventDefault();
        deleteSelection();
        return;
      }
      if (event.key === 'Escape') select(null);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) editor.redo();
        else editor.undo();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        editor.redo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selection, deleteSelection, select, editor]);

  if (editor.loading) {
    return <p className="px-10 pt-9 text-[13px] text-text-muted">Opening…</p>;
  }

  if (editor.error || !graph || !workflow) {
    return (
      <div className="px-10 pt-9">
        <Button onClick={onBack}>
          <ArrowLeft className="size-4" strokeWidth={1.75} />
          Workflows
        </Button>
        <p className="mt-6 text-[13px] text-text-primary">Could not open this workflow.</p>
        {editor.error ? (
          <pre className="mt-2 max-w-[70ch] overflow-auto rounded-control bg-surface-2 p-3 font-mono text-[11.5px] whitespace-pre-wrap text-text-secondary">
            {editor.error}
          </pre>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border-subtle bg-surface-1 px-4">
        <IconButton label="Back to workflows" icon={<ArrowLeft className="size-4" strokeWidth={1.75} />} onClick={onBack} />
        <input
          value={workflow.name}
          onChange={(event) => editor.rename(event.target.value)}
          maxLength={80}
          aria-label="Workflow name"
          className="min-w-0 max-w-[32ch] flex-1 rounded-control border border-transparent bg-transparent px-2 py-1 text-[14px] font-medium text-text-primary hover:border-border-subtle focus:border-accent-bright focus:outline-none"
        />
        <SaveBadge state={editor.saveState} at={workflow.updatedAt} />
        <div className="flex-1" />
        <IconButton
          label="View the stored JSON"
          icon={<Code2 className="size-4" strokeWidth={1.75} />}
          onClick={() => setShowJson(true)}
        />
        {/* Running is the one thing here that touches a repository, so it is the one primary button. */}
        <Button
          variant="primary"
          disabled={run.running || run.starting}
          onClick={() => {
            setShowRun(true);
            // The server runs what is on disk, so the pending autosave has to land first.
            void editor.flush().then((saved) => {
              if (saved) void run.start();
            });
          }}
        >
          <Play className="size-4" strokeWidth={2} />
          {run.running ? 'Running…' : 'Run'}
        </Button>
        {run.run && !showRun ? (
          <IconButton
            label="Show the last run"
            icon={<ListChecks className="size-4" strokeWidth={1.75} />}
            onClick={() => setShowRun(true)}
          />
        ) : null}
        <IconButton
          label="Undo"
          icon={<Undo2 className="size-4" strokeWidth={1.75} />}
          disabled={!editor.canUndo}
          onClick={editor.undo}
        />
        <IconButton
          label="Redo"
          icon={<Redo2 className="size-4" strokeWidth={1.75} />}
          disabled={!editor.canRedo}
          onClick={editor.redo}
        />
        <WorkflowMenu
          onCopyId={() => void navigator.clipboard.writeText(workflow.id)}
          onDelete={() =>
            setConfirm({
              title: `Delete ${workflow.name}?`,
              description: 'The workflow file is removed from disk. This cannot be undone.',
              files: [`${workflow.name} — ${graph?.steps.length ?? 0} step${graph?.steps.length === 1 ? '' : 's'}`],
              confirmLabel: 'Delete workflow',
              tone: 'danger',
              onConfirm: async () => {
                await workflowsApi.remove(workflow.id);
                onBack();
              }
            })
          }
        />
      </header>

      <div className="relative flex min-h-0 flex-1">
        <Canvas
          graph={graph}
          selection={selection}
          warnings={warnings}
          viewport={viewport}
          onViewportChange={setViewport}
          onSizeChange={setSize}
          onSelect={select}
          onNodeDrag={(id: string, position: StepPosition) => apply((current) => moveStep(current, id, position), { transient: true })}
          onNodesDrag={(moves) =>
            apply((current) => moves.reduce((g, move) => moveStep(g, move.id, move.position), current), {
              transient: true
            })
          }
          onRenameGroup={(id, name) => apply((current) => renameGroup(current, id, name))}
          onToggleGroup={(id) =>
            apply((current) => setGroupCollapsed(current, id, current.groups.find((g) => g.id === id)?.collapsed !== true))
          }
          onDeleteGroup={(id) => apply((current) => removeGroup(current, id))}
          onGestureEnd={commit}
          onConnect={(from: string, to: string, branchLabel?: BranchOutput) =>
            apply((current) => connect(current, from, to, branchLabel))
          }
          onDisconnect={(edgeId: string) => apply((current) => disconnect(current, edgeId))}
          connectionProblem={(from, to, branchLabel) => connectionProblem(graph, from, to, branchLabel)}
          stepStatuses={stepStatuses}
        />

        <StepPalette
          onAdd={addStepOfKind}
          onAddGroup={groupSelectedStep}
          canAddGroup={selection?.kind === 'step' && graph.groups.length < WORKFLOW_LIMITS.groups}
        />

        {selection ? (
          <Inspector
            selection={selection}
            graph={graph}
            projects={projects}
            warnings={warnings}
            onStepGroupChange={(id: string, groupId: string | null) =>
              apply((current) => setStepGroup(current, id, groupId))
            }
            onRenameStep={(id: string, name: string) => apply((current) => renameStep(current, id, name))}
            onConfigChange={(id: string, patch: Record<string, unknown>) =>
              apply((current) => updateConfig(current, id, patch))
            }
            onTriggerChange={(patch: Partial<WorkflowTrigger>) => apply((current) => updateTrigger(current, patch))}
            allowPush={workflow.allowPush === true}
            onAllowPushChange={editor.setAllowPush}
            onDelete={deleteSelection}
            onClose={() => select(null)}
          />
        ) : null}

        {showRun ? (
          <RunPanel
            run={run.run}
            error={run.error}
            starting={run.starting}
            history={run.history}
            onStop={() => void run.stop()}
            onClose={() => setShowRun(false)}
            onSelectStep={(stepId) => select({ kind: 'step', id: stepId })}
            onShowRun={(runId) => void run.show(runId)}
          />
        ) : null}
      </div>

      <WorkflowJsonDialog workflow={workflow} open={showJson} onOpenChange={setShowJson} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

/**
 * Whether the work is on disk, in four words or fewer.
 *
 * Shown always rather than only when something is wrong: autosave that is invisible is autosave you
 * do not trust, and "Saved" beside the name is the whole reason there is no save button.
 */
function SaveBadge({ state, at }: { state: SaveState; at: string }) {
  const text: Record<SaveState, string> = {
    clean: 'Saved',
    pending: 'Unsaved changes',
    saving: 'Saving…',
    error: 'Not saved'
  };
  return (
    <span
      className={`flex shrink-0 items-center gap-1.5 text-[12px] ${state === 'error' ? 'text-danger' : 'text-text-muted'}`}
    >
      {/* The tick is green because "on disk" is a success, which is one of the two things green is
          allowed to mean. It appears only in the clean state, so it never marks work that is still
          in flight as done. */}
      {state === 'clean' ? <Check className="size-3.5 shrink-0 text-success" strokeWidth={2.5} /> : null}
      {text[state]}
      {/* When it was last written, so "Saved" is a fact with a time on it rather than a mood. */}
      {state === 'clean' ? (
        <>
          <span aria-hidden>·</span>
          <time dateTime={at}>{sinceSave(at)}</time>
        </>
      ) : null}
    </span>
  );
}

/** How long ago the file was written, in as few characters as will still be read. */
function sinceSave(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
