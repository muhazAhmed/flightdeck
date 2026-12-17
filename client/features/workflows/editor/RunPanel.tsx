import { useEffect, useState } from 'react';
import { Check, History, Loader2, Minus, Square, X } from 'lucide-react';
import type { Run, RunError, RunStatus, RunStep, RunStepStatus, RunSummary } from '@shared/runs';
import { IconButton } from '@/shared/ui/IconButton';
import { Note } from './fields';

export interface RunPanelProps {
  run: Run | null;
  /** Set when a run could not be started or its stream broke. */
  error: { message: string; detail?: string } | null;
  starting: boolean;
  /** Every run on disk for this workflow, newest first. */
  history: RunSummary[];
  onStop: () => void;
  onClose: () => void;
  /** Click a step row to select it on the canvas. */
  onSelectStep: (stepId: string) => void;
  /** Open an older run from the history. */
  onShowRun: (runId: string) => void;
}

const STATUS_LABELS: Record<RunStatus, string> = {
  running: 'Running…',
  succeeded: 'Succeeded',
  failed: 'Failed',
  stopped: 'Stopped'
};

function formatDuration(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}s`;
  const total = Math.round(safe / 1000);
  return `${Math.floor(total / 60)}m ${total % 60}s`;
}

function elapsed(startedAt: string, endedAt: string | null, now: number): string {
  const start = Date.parse(startedAt);
  const end = endedAt ? Date.parse(endedAt) : now;
  return formatDuration(end - start);
}

/** Re-renders once a second while `active`, so a running duration moves without any streamed state. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function copy(text: string) {
  void navigator.clipboard.writeText(text);
}

function CodeBlock({ text, capped }: { text: string; capped?: boolean }) {
  return (
    // The copy button sits on the block rather than under it: at this width a row of its own was
    // reading as another piece of output.
    <div className="group relative">
      <pre
        className={`w-full whitespace-pre-wrap break-words rounded-control bg-surface-2 px-2 py-1.5 pr-14 font-mono text-[12px] leading-snug text-text-secondary${capped ? ' max-h-64 overflow-y-auto' : ''}`}
      >
        {text}
      </pre>
      <button
        type="button"
        onClick={() => copy(text)}
        className="absolute top-1 right-1 rounded-control border border-border-subtle bg-surface-1 px-1.5 py-0.5 text-[11px] text-text-muted opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-text-primary"
      >
        Copy
      </button>
    </div>
  );
}

function ErrorBlock({ error }: { error: { message: string; detail?: string } }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[13px] leading-snug text-danger">{error.message}</p>
      {error.detail ? <CodeBlock text={error.detail} capped /> : null}
    </div>
  );
}

function StepMark({ status }: { status: RunStepStatus }) {
  switch (status) {
    case 'succeeded':
      return <Check aria-label="Succeeded" className="size-4 shrink-0 text-success" />;
    case 'failed':
      return <X aria-label="Failed" className="size-4 shrink-0 text-danger" />;
    case 'running':
      return <Loader2 aria-label="Running" className="size-4 shrink-0 animate-spin text-text-secondary" />;
    default:
      return <Minus aria-label="Skipped" className="size-4 shrink-0 text-text-muted" />;
  }
}

/** How long ago, in the one unit that reads at a glance. */
function ago(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

const STARTED_BY: Record<string, string> = { webhook: 'webhook', schedule: 'schedule', manual: 'by hand' };

/**
 * The runs before this one.
 *
 * A list rather than a page: the server keeps the last twenty per workflow, which is short enough
 * to read and long enough to find the one that failed yesterday.
 */
function HistoryList({ runs, now, onPick }: { runs: RunSummary[]; now: number; onPick: (id: string) => void }) {
  return (
    <ul className="flex max-h-64 flex-col overflow-y-auto border-b border-border-subtle bg-surface-2/60">
      {runs.map((entry) => (
        <li key={entry.id}>
          <button
            type="button"
            onClick={() => onPick(entry.id)}
            className="flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-surface-2"
          >
            <StepMark status={entry.status === 'running' ? 'running' : entry.status === 'succeeded' ? 'succeeded' : entry.status === 'failed' ? 'failed' : 'skipped'} />
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-text-secondary">
              {ago(entry.startedAt, now)}
              <span className="ml-1.5 text-text-muted">{STARTED_BY[entry.startedBy ?? 'manual']}</span>
            </span>
            <span className="shrink-0 tabular-nums text-[11.5px] text-text-muted">
              {entry.endedAt ? formatDuration(Date.parse(entry.endedAt) - Date.parse(entry.startedAt)) : '…'}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function StepItem({ step, now, onSelect }: { step: RunStep; now: number; onSelect: () => void }) {
  const stepError: RunError | undefined = step.error;
  return (
    <li className="flex flex-col gap-1.5 rounded-card border border-border-subtle bg-surface-2/40 p-2">
      <button
        type="button"
        onClick={onSelect}
        className="flex w-full items-center gap-2 rounded-control text-left hover:bg-surface-2"
      >
        <StepMark status={step.status} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-text-primary">{step.name}</span>
        {step.branchTaken !== undefined ? (
          <span
            className={`rounded-control border border-border-subtle px-1.5 text-[11px] ${
              String(step.branchTaken) === 'true' ? 'font-medium text-text-secondary' : 'text-text-muted'
            }`}
          >
            {String(step.branchTaken)}
          </span>
        ) : null}
        {/* Said only when it is true: "1 attempt" on every row would be noise on every row. */}
        {step.attempts && step.attempts > 1 ? (
          <span className="shrink-0 text-[11px] text-text-muted">{step.attempts} attempts</span>
        ) : null}
        <span className="text-[11px] text-text-muted">{step.kind}</span>
        <span className="text-[11px] tabular-nums text-text-muted">
          {step.status === 'skipped' ? '' : elapsed(step.startedAt, step.endedAt, now)}
        </span>
      </button>
      {stepError ? <ErrorBlock error={stepError} /> : null}
      {/* A failed HTTP call puts the response body in both the detail and the output. Showing it
          twice reads as two different things having gone wrong. */}
      {step.output && !(stepError?.detail && step.output.includes(stepError.detail)) ? (
        <CodeBlock text={step.output} capped />
      ) : null}
    </li>
  );
}

export function RunPanel({ run, error, starting, history, onStop, onClose, onSelectStep, onShowRun }: RunPanelProps) {
  const running = run?.status === 'running';
  const now = useNow(running);
  const [showHistory, setShowHistory] = useState(false);
  // Older runs only: the one on screen is already on screen.
  const others = history.filter((entry) => entry.id !== run?.id);

  return (
    <aside aria-label="Run" className="flex h-full w-[340px] shrink-0 flex-col overflow-y-auto border-l border-border-subtle bg-surface-1">
      <header className="flex items-center gap-1 border-b border-border-subtle px-4 py-2.5">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium text-text-primary">Run</h2>
        {others.length > 0 ? (
          <IconButton
            label={showHistory ? 'Hide earlier runs' : `Earlier runs (${others.length})`}
            icon={<History className="size-4" />}
            onClick={() => setShowHistory((open) => !open)}
          />
        ) : null}
        {running ? <IconButton label="Stop the run" icon={<Square className="size-4" />} onClick={onStop} /> : null}
        <IconButton label="Close the run panel" icon={<X className="size-4" />} onClick={onClose} />
      </header>
      {showHistory ? (
        <HistoryList
          runs={others}
          now={now}
          onPick={(id) => {
            setShowHistory(false);
            onShowRun(id);
          }}
        />
      ) : null}
      <div className="flex flex-col gap-3 p-4">
        {run ? (
          <p className="text-[13px] text-text-secondary">
            {STATUS_LABELS[run.status]}
            {run.startedBy === 'webhook' ? <span className="ml-2 text-text-muted">from a webhook</span> : null}
            {run.startedBy === 'schedule' ? <span className="ml-2 text-text-muted">on a schedule</span> : null}
            <span className="ml-2 tabular-nums text-text-muted">{elapsed(run.startedAt, run.endedAt, now)}</span>
          </p>
        ) : null}
        {/* What the delivery carried. Without it, debugging a template means guessing at a body
            nobody kept. */}
        {run?.triggerBody ? (
          <details className="group">
            <summary className="w-fit cursor-pointer text-[12px] text-text-muted hover:text-text-primary">Payload</summary>
            <div className="pt-1.5">
              <CodeBlock text={run.triggerBody} capped />
            </div>
          </details>
        ) : null}
        {starting && !run ? <p className="text-[13px] text-text-secondary">Starting…</p> : null}
        {error ? <ErrorBlock error={error} /> : null}
        {run?.error ? <ErrorBlock error={run.error} /> : null}
        {run && run.steps.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {run.steps.map((step) => (
              <StepItem key={step.stepId} step={step} now={now} onSelect={() => onSelectStep(step.stepId)} />
            ))}
          </ul>
        ) : null}
        {!run && !starting && !error ? <Note>No run yet. Press Run to try this workflow.</Note> : null}
      </div>
    </aside>
  );
}
