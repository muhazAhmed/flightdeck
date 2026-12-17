/**
 * What happens when a workflow runs, as stored on disk and streamed to the client.
 *
 * A run is one pass through one graph, executed in this process, one step at a time. There is no
 * queue, no scheduler and no second process: a step that needs an agent hands the prompt to one
 * `claude` session and waits for it (CLAUDE.md, "Do not build agent routing").
 *
 * A run is also a file — `~/.flightdeck/runs/<workflowId>/<runId>.json` — for the same reason a
 * workflow is: the user can read it, copy it, and lose one of them without losing the rest.
 */
import type { BranchOutput, StepKind, TriggerKind } from './workflows.js';

/** Bumped when a stored run's shape changes in a way a reader must notice. */
export const RUN_VERSION = 1;

/**
 * How a run ended, or that it has not.
 *
 * `failed` means a step failed and the run stopped there; `stopped` means a person pressed stop.
 * They are separate because only one of them is a problem.
 */
export type RunStatus = 'running' | 'succeeded' | 'failed' | 'stopped';

/**
 * How one step fared.
 *
 * `skipped` is for a step the run reached but did not execute — a note, which exists to be read by
 * people — and for the side of a branch nothing was wired to.
 */
export type RunStepStatus = 'running' | 'succeeded' | 'failed' | 'skipped';

export interface RunError {
  message: string;
  /** The real stderr, HTTP body or exception text, verbatim. Never a summary. */
  detail?: string;
  code?: string;
}

export interface RunStep {
  stepId: string;
  /** Copied from the graph as it was when the run started: editing a step must not rewrite history. */
  name: string;
  kind: StepKind;
  status: RunStepStatus;
  startedAt: string;
  endedAt: string | null;
  /** Whatever the step produced, as text. Truncated to `RUN_LIMITS.output`. */
  output: string;
  error?: RunError;
  /** Set on a branch: which way it went. */
  branchTaken?: BranchOutput;
  /**
   * How many times this step was tried. Absent or 1 means it ran once. Only the last attempt's
   * output and error are kept: what failed three times in a row failed for one reason, and three
   * copies of it in the panel is three times the reading for none of the information.
   */
  attempts?: number;
}

export interface Run {
  id: string;
  workflowId: string;
  /** Copied in so a finished run still reads sensibly after the workflow is renamed or deleted. */
  workflowName: string;
  version: number;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
  steps: RunStep[];
  /** Why the whole run failed, when no single step is to blame — an unwired trigger, say. */
  error?: RunError;
  /**
   * What started it. Optional because runs recorded before webhooks were served have no such
   * field, and a missing one means what it looked like at the time: somebody pressed Run.
   */
  startedBy?: TriggerKind;
  /** The webhook body, as delivered. Absent on a manual run. Truncated to `RUN_LIMITS.output`. */
  triggerBody?: string;
}

/** Enough to draw a row in a run list without reading every step's output. */
export interface RunSummary {
  id: string;
  workflowId: string;
  workflowName: string;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
  stepCount: number;
  startedBy?: TriggerKind;
}

export function summariseRun(run: Run): RunSummary {
  return {
    id: run.id,
    workflowId: run.workflowId,
    workflowName: run.workflowName,
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    stepCount: run.steps.length,
    startedBy: run.startedBy
  };
}

export const RUN_LIMITS = {
  /** Per step. A diff or an API response can be enormous; the panel has to stay openable. */
  output: 20_000,
  /** Total steps one run may execute. A graph may legally contain a cycle, so something has to
   *  stop it, and a number the user can be told beats a hang. */
  steps: 200,
  /** Runs kept per workflow. The oldest by write time are deleted whenever a run is written. */
  history: 20,
  /** How long one HTTP step may take before it is a failure. */
  httpTimeoutMs: 30_000,
  /** The most times a step may be retried, on top of the first try. */
  retries: 5,
  /** The wait before retry n, multiplied by n: 2s, then 4s, then 6s. Long enough for a service to
   *  come back, short enough that a person watching does not think it has hung. */
  retryDelayMs: 2000
} as const;

/**
 * What the run stream sends.
 *
 * `snapshot` arrives first on every connection, so a client that attaches late — or re-attaches
 * after a reload — is never guessing what it missed.
 */
export type RunEvent =
  | { type: 'snapshot'; run: Run }
  | { type: 'step-start'; step: RunStep }
  /** Streamed text from an agent step, already coalesced server-side. */
  | { type: 'step-output'; stepId: string; chunk: string }
  | { type: 'step-end'; step: RunStep }
  | { type: 'run-end'; run: Run };
