import { useState } from 'react';
import { BoxSelect, Plus, X } from 'lucide-react';
import { STEP_LABELS, type StepKind } from '@shared/workflows';
import { KIND_STYLE } from '../kinds';

export interface StepPaletteProps {
  onAdd: (kind: StepKind) => void;
  /** Wrap the selected step in a new group. Off while no step is selected: an empty group has nowhere to be drawn. */
  onAddGroup: () => void;
  canAddGroup: boolean;
}

const ENTRIES: { kind: StepKind; description: string }[] = [
  { kind: 'agent', description: 'Hand a prompt to Claude in one of your projects.' },
  { kind: 'http', description: 'Call an API and keep the response.' },
  { kind: 'git', description: 'Read, stage, or — once this workflow is armed — commit and push.' },
  { kind: 'branch', description: 'If / else: follow one of two paths.' },
  { kind: 'note', description: 'A label for the canvas. Does nothing when run.' }
];

export function StepPalette({ onAdd, onAddGroup, canAddGroup }: StepPaletteProps) {
  const [open, setOpen] = useState(true);

  // Collapsible so it never sits on top of the graph the user is trying to read.
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Add a step"
        title="Add a step"
        className="absolute top-4 left-4 z-10 flex size-9 items-center justify-center rounded-card border border-border-subtle bg-surface-1 text-text-secondary shadow-raise hover:bg-surface-2 hover:text-text-primary"
      >
        <Plus className="size-4" />
      </button>
    );
  }

  return (
    <div className="absolute top-4 left-4 z-10 w-[260px] rounded-card border border-border-subtle bg-surface-1 shadow-raise">
      <div className="flex items-center justify-between px-3 pt-2.5 pb-1">
        <h2 className="text-[12px] font-medium text-text-secondary">Add a node</h2>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Collapse the step palette"
          className="flex size-6 items-center justify-center rounded-chip text-text-muted hover:bg-surface-2 hover:text-text-primary"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <ul className="flex flex-col p-1.5 pt-0.5">
        {ENTRIES.map(({ kind, description }) => {
          const { icon: Icon, tile } = KIND_STYLE[kind];
          return (
          <li key={kind}>
            <button
              type="button"
              onClick={() => onAdd(kind)}
              className="flex w-full items-start gap-2.5 rounded-control px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
            >
              <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-control ${tile}`}>
                <Icon className="size-3.5" />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] font-medium text-text-primary">{STEP_LABELS[kind]}</span>
                <span className="text-[12px] leading-snug text-text-muted">{description}</span>
              </span>
            </button>
          </li>
          );
        })}
        <li>
          <button
            type="button"
            onClick={onAddGroup}
            disabled={!canAddGroup}
            className="flex w-full items-start gap-2.5 rounded-control px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-control bg-surface-2 text-text-secondary">
              <BoxSelect className="size-3.5" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-[13px] font-medium text-text-primary">Group</span>
              <span className="text-[12px] leading-snug text-text-muted">
                {canAddGroup
                  ? 'Box the selected step; add more from their Group field.'
                  : 'Select a step first, then box it into a group.'}
              </span>
            </span>
          </button>
        </li>
      </ul>
    </div>
  );
}
