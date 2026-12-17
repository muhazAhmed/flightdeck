import type { PointerEvent } from 'react';
import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import type { WorkflowGroup } from '@shared/workflows';
import { WORKFLOW_LIMITS } from '@shared/workflows';
import { GROUP_HEADER, type Box } from './geometry';

interface GroupFrameProps {
  group: WorkflowGroup;
  /** Where it is drawn, from `boxOfGroup`. A group with no members is never rendered, so never null here. */
  box: Box;
  stepCount: number;
  onRename: (name: string) => void;
  onToggle: () => void;
  onDelete: () => void;
  /** Pointer down on the part that drags: the header when open, the whole box when shut. */
  onDragPointerDown: (event: PointerEvent<HTMLElement>) => void;
}

/** Controls inside a draggable area must not start the drag. */
const stop = (event: PointerEvent<HTMLElement>) => event.stopPropagation();

export function GroupFrame({ group, box, stepCount, onRename, onToggle, onDelete, onDragPointerDown }: GroupFrameProps) {
  const collapsed = group.collapsed === true;
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  const steps = `${stepCount} step${stepCount === 1 ? '' : 's'}`;
  const deleteLabel = `Remove the ${group.name || 'group'} box (its ${steps} stay)`;

  const nameInput = (
    <input
      value={group.name}
      onChange={(event) => onRename(event.target.value)}
      onPointerDown={stop}
      maxLength={WORKFLOW_LIMITS.stepName}
      placeholder="Untitled group"
      aria-label="Group name"
      className="min-w-0 flex-1 cursor-text rounded-chip border border-transparent bg-transparent px-1.5 py-0.5 text-[13px] font-medium text-text-primary placeholder:text-text-muted hover:border-border-subtle focus:border-accent-bright focus:outline-none"
    />
  );
  const toggle = (
    <button
      type="button"
      onPointerDown={stop}
      onClick={onToggle}
      aria-label={collapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
      title={collapsed ? 'Expand' : 'Collapse'}
      className="flex size-6 shrink-0 items-center justify-center rounded-chip text-text-muted hover:bg-surface-3 hover:text-text-primary"
    >
      <Chevron className="size-4" />
    </button>
  );
  const remove = (
    <button
      type="button"
      onPointerDown={stop}
      onClick={onDelete}
      aria-label={deleteLabel}
      title={deleteLabel}
      className="flex size-6 shrink-0 items-center justify-center rounded-chip text-text-muted hover:bg-fill-danger hover:text-danger"
    >
      <Trash2 className="size-3.5" />
    </button>
  );

  if (collapsed) {
    return (
      <div
        onPointerDown={onDragPointerDown}
        className="absolute box-border flex cursor-move select-none flex-col justify-center gap-0.5 rounded-card border border-border-default bg-surface-1 px-2 shadow-card hover:shadow-raise"
        style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
      >
        <div className="flex items-center gap-1">
          {toggle}
          {nameInput}
          {remove}
        </div>
        <div className="truncate pl-8 text-xs leading-4 text-text-muted">{steps}</div>
      </div>
    );
  }

  // The frame itself lets pointers through so clicking inside it still pans and deselects; only the
  // header is a handle. Otherwise a big group would be a wall over the nodes' empty space.
  return (
    <div
      className="pointer-events-none absolute box-border rounded-card border border-border-subtle bg-surface-2/60"
      style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      <div
        onPointerDown={onDragPointerDown}
        className="pointer-events-auto flex cursor-move select-none items-center gap-1 px-2"
        style={{ height: GROUP_HEADER }}
      >
        {toggle}
        {nameInput}
        <span className="shrink-0 text-xs text-text-muted">{steps}</span>
        {remove}
      </div>
    </div>
  );
}
