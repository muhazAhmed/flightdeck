import type { PointerEvent } from 'react';
import { Check, GitBranch, Globe, Loader2, Minus, Split, Sparkles, StickyNote, X, type LucideIcon } from 'lucide-react';
import type { RunStepStatus } from '@shared/runs';
import { BRANCH_OUTPUTS, type BranchOutput, type StepKind, type WorkflowStep } from '@shared/workflows';
import { NODE_WIDTH, nodeHeight } from './geometry';

const ICONS: Record<StepKind, LucideIcon> = {
  agent: Sparkles,
  http: Globe,
  git: GitBranch,
  branch: Split,
  note: StickyNote
};

/** `ok` and `refused` are only set on the node under the cursor while a connection is being dragged. */
export type ConnectTarget = 'ok' | 'refused' | null;

interface StepNodeProps {
  step: WorkflowStep;
  selected: boolean;
  /** The warning sentence, if any; shown as a quiet dot, never as a blocker. */
  warning?: string;
  /** How this step fared in the run being watched. Absent when nothing has run. */
  runStatus?: RunStepStatus;
  target: ConnectTarget;
  onBodyPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPortPointerDown: (event: PointerEvent<HTMLElement>, output?: BranchOutput) => void;
}

/** One line, derived from config. Empty config says what is missing rather than showing a blank. */
function summarise(step: WorkflowStep): string {
  switch (step.kind) {
    case 'agent':
      return step.config.projectId || 'No project yet';
    case 'http': {
      const url = step.config.url?.trim();
      if (!url) return 'No URL yet';
      let target = url;
      try {
        const parsed = new URL(url);
        target = parsed.pathname + parsed.search;
      } catch {
        // A template like `{{ steps.x.output }}/tickets` is not a URL yet; show it as typed.
      }
      return `${step.config.method ?? 'GET'} ${target}`;
    }
    case 'git':
      return step.config.operation ?? 'status';
    case 'branch': {
      const { left, operator, right } = step.config;
      if (!left?.trim()) return 'No condition yet';
      const clip = (text: string) => (text.length > 16 ? `${text.slice(0, 15)}…` : text);
      const parts = [clip(left.trim()), operator ?? 'equals'];
      if (right?.trim()) parts.push(clip(right.trim()));
      return parts.join(' ');
    }
    case 'note':
      return step.config.text?.split('\n').find((line) => line.trim())?.trim() || 'Empty note';
  }
}

export function StepNode({
  step,
  selected,
  warning,
  runStatus,
  target,
  onBodyPointerDown,
  onPortPointerDown
}: StepNodeProps) {
  const Icon = ICONS[step.kind];
  const height = nodeHeight(step.kind);
  const isNote = step.kind === 'note';
  const isBranch = step.kind === 'branch';

  // Width and height are fixed by geometry.ts: edges are drawn to ports before layout happens.
  const frame = isNote
    ? 'border border-dashed bg-surface-2'
    : 'border bg-surface-1 shadow-card hover:shadow-raise';
  const tone =
    target === 'refused'
      ? 'border-danger ring-2 ring-fill-danger'
      : target === 'ok'
        ? 'border-accent-bright ring-2 ring-accent-subtle'
        : selected
          ? `border-accent-bright ring-2 ring-accent-subtle ${isNote ? '' : 'shadow-raise'}`
          : isNote
            ? 'border-border-default'
            : 'border-border-subtle';

  return (
    <div
      onPointerDown={onBodyPointerDown}
      className={`absolute box-border flex cursor-move select-none items-center gap-2.5 rounded-card px-3 ${frame} ${tone}`}
      style={{ left: step.position.x, top: step.position.y, width: NODE_WIDTH, height }}
    >
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent-subtle text-accent-bright">
        <Icon className="h-3.5 w-3.5" aria-hidden />
      </div>
      {/* Branch reserves room on the right for its true/false labels. */}
      <div className={`min-w-0 flex-1 ${isBranch ? 'pr-9' : ''}`}>
        <div className="truncate text-sm font-medium leading-5 text-text-primary">{step.name}</div>
        <div className="truncate text-xs leading-4 text-text-muted">{summarise(step)}</div>
      </div>

      {/* A run's result sits where the warning dot does and replaces it: while you are watching a
          run, how the step actually went matters more than what it was missing before it. */}
      {runStatus ? (
        <RunMark status={runStatus} />
      ) : (
        warning && (
          <span title={warning} aria-label={warning} className="absolute right-2 top-2 h-2 w-2 rounded-full bg-warn" />
        )
      )}

      {!isNote && (
        // Input is visual only: a drop lands on the whole node, which is a far bigger target than a dot.
        <span
          className="pointer-events-none absolute h-2.5 w-2.5 rounded-full border-2 border-border-default bg-surface-1"
          style={{ left: -5, top: height / 2 - 5 }}
        />
      )}

      {isBranch
        ? BRANCH_OUTPUTS.map((output) => {
            const y = output === 'true' ? height / 3 : (height * 2) / 3;
            return (
              <div key={output}>
                {/* Weight, not colour: a branch's true side is not a success, and green here would
                    spend the one meaning green has. */}
                <span
                  className={`pointer-events-none absolute -translate-y-1/2 text-[10px] leading-none ${
                    output === 'true' ? 'font-medium text-text-secondary' : 'text-text-muted'
                  }`}
                  style={{ right: 14, top: y }}
                >
                  {output}
                </span>
                <OutputPort
                  y={y}
                  label={`Connect from ${step.name}, ${output}`}
                  onPointerDown={(event) => onPortPointerDown(event, output)}
                />
              </div>
            );
          })
        : !isNote && (
            <OutputPort
              y={height / 2}
              label={`Connect from ${step.name}`}
              onPointerDown={(event) => onPortPointerDown(event)}
            />
          )}
    </div>
  );
}

/**
 * How a step fared, on the node itself.
 *
 * Colour only where colour means something: succeeded and failed. Running and skipped are an icon
 * and nothing more, so the two that matter stay the only two that catch the eye.
 */
function RunMark({ status }: { status: RunStepStatus }) {
  const marks: Record<RunStepStatus, { Icon: LucideIcon; tone: string; label: string; spin?: boolean }> = {
    running: { Icon: Loader2, tone: 'text-text-secondary', label: 'Running', spin: true },
    succeeded: { Icon: Check, tone: 'text-success', label: 'Succeeded' },
    failed: { Icon: X, tone: 'text-danger', label: 'Failed' },
    skipped: { Icon: Minus, tone: 'text-text-muted', label: 'Skipped' }
  };
  const { Icon, tone, label, spin } = marks[status];
  return (
    <span title={label} aria-label={label} className={`absolute right-2 top-2 ${tone}`}>
      <Icon className={`h-3.5 w-3.5 ${spin ? 'animate-spin' : ''}`} strokeWidth={2.5} />
    </span>
  );
}

function OutputPort({
  y,
  label,
  onPointerDown
}: {
  y: number;
  label: string;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
}) {
  return (
    // 16px hit area around a 10px dot: easy to grab, quiet to look at.
    <div
      onPointerDown={onPointerDown}
      aria-label={label}
      className="group absolute flex h-4 w-4 cursor-crosshair items-center justify-center"
      style={{ left: NODE_WIDTH - 8, top: y - 8 }}
    >
      <span className="h-2.5 w-2.5 rounded-full border-2 border-border-default bg-surface-1 group-hover:border-accent-bright" />
    </div>
  );
}
