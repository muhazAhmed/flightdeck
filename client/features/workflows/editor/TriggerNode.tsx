import type { PointerEvent } from 'react';
import { Play } from 'lucide-react';
import type { TriggerKind, WorkflowTrigger } from '@shared/workflows';
import { TRIGGER_SIZE } from './geometry';

const TRIGGER_LABELS: Record<TriggerKind, string> = {
  manual: 'Manual',
  webhook: 'Webhook',
  schedule: 'Schedule'
};

interface TriggerNodeProps {
  trigger: WorkflowTrigger;
  selected: boolean;
  onBodyPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPortPointerDown: (event: PointerEvent<HTMLElement>) => void;
}

/**
 * Where a run starts: one output, no input, and it cannot be deleted.
 *
 * Fully rounded on the left-to-right axis so it reads as a start, not as one more step.
 */
export function TriggerNode({ trigger, selected, onBodyPointerDown, onPortPointerDown }: TriggerNodeProps) {
  return (
    <div
      onPointerDown={onBodyPointerDown}
      className={`absolute box-border flex cursor-move select-none items-center gap-2.5 rounded-card border bg-surface-1 px-3 shadow-card hover:shadow-raise ${
        selected ? 'border-accent-bright shadow-raise ring-2 ring-accent-subtle' : 'border-border-subtle'
      }`}
      style={{
        left: trigger.position.x,
        top: trigger.position.y,
        width: TRIGGER_SIZE.width,
        height: TRIGGER_SIZE.height
      }}
    >
      {/* The trigger is the one filled tile on the canvas, and it takes the gradient the Run button
          takes: both are "this is where a run starts", said twice in the same voice. */}
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent bg-[image:var(--accent-gradient)] text-accent-fg shadow-accent">
        <Play className="h-3.5 w-3.5 fill-current" aria-hidden />
      </div>
      {/* A named trigger says what it is above how it starts; an unnamed one keeps the old reading. */}
      <div className="min-w-0">
        <div className="text-[11px] leading-4 text-text-muted">
          {trigger.name?.trim() ? TRIGGER_LABELS[trigger.kind] : 'Trigger'}
        </div>
        <div className="truncate text-sm font-medium leading-5 text-text-primary">
          {trigger.name?.trim() || TRIGGER_LABELS[trigger.kind]}
        </div>
      </div>
      {/* 16px hit area around a 10px dot: the port has to be easy to grab and quiet to look at. */}
      <div
        onPointerDown={onPortPointerDown}
        aria-label="Connect from the trigger"
        className="group absolute flex h-4 w-4 cursor-crosshair items-center justify-center"
        style={{ left: TRIGGER_SIZE.width - 8, top: TRIGGER_SIZE.height / 2 - 8 }}
      >
        <span className="h-2.5 w-2.5 rounded-full border-2 border-border-default bg-surface-1 group-hover:border-accent-bright" />
      </div>
    </div>
  );
}
