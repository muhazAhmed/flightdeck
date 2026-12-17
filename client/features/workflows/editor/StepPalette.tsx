import { useState } from 'react';
import { GitBranch, Globe, Plus, Sparkles, Split, StickyNote, X, type LucideIcon } from 'lucide-react';
import { STEP_LABELS, type StepKind } from '@shared/workflows';

export interface StepPaletteProps {
  onAdd: (kind: StepKind) => void;
}

const ENTRIES: { kind: StepKind; icon: LucideIcon; description: string }[] = [
  { kind: 'agent', icon: Sparkles, description: 'Hand a prompt to Claude in one of your projects.' },
  { kind: 'http', icon: Globe, description: 'Call an API and keep the response.' },
  { kind: 'git', icon: GitBranch, description: 'Read status or diff, or stage changes. Never commits.' },
  { kind: 'branch', icon: Split, description: 'If / else: follow one of two paths.' },
  { kind: 'note', icon: StickyNote, description: 'A label for the canvas. Does nothing when run.' }
];

export function StepPalette({ onAdd }: StepPaletteProps) {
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
        <h2 className="text-[12px] font-medium text-text-secondary">Add a step</h2>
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
        {ENTRIES.map(({ kind, icon: Icon, description }) => (
          <li key={kind}>
            <button
              type="button"
              onClick={() => onAdd(kind)}
              className="flex w-full items-start gap-2.5 rounded-control px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-accent-bright" aria-hidden />
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] font-medium text-text-primary">{STEP_LABELS[kind]}</span>
                <span className="text-[12px] leading-snug text-text-muted">{description}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
