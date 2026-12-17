/**
 * What a workflow is, as stored on disk and as sent over the wire.
 *
 * A workflow is a graph the user draws: a trigger, then steps that call a project, an MCP server or
 * an HTTP API, wired together. This file deliberately describes the SHAPE and not yet the running
 * of it — steps and edges are the stable part, and the editor and the runner are being built on top
 * of them. Anything a step needs that is specific to its kind lives in its own `config`, so adding
 * a kind never changes this file's other types.
 *
 * One JSON file per workflow under the Flight Deck data directory. No database: this is one machine
 * and a handful of graphs, and a file is something the user can read, copy and version themselves.
 */

/** Bumped when a stored file's shape changes in a way a reader must notice. */
export const WORKFLOW_VERSION = 1;

/**
 * What starts a run.
 *
 * `manual` is the only one that needs nothing else to exist, which is why it is the default for a
 * new workflow — a workflow you cannot run until you have also configured a webhook is a workflow
 * you cannot try.
 */
export type TriggerKind = 'manual' | 'webhook' | 'schedule';

/**
 * What a step does. One kind per thing Flight Deck can actually drive, so an unimplemented kind can
 * never be drawn onto a canvas:
 *   `agent`   — hand a prompt to a Claude session in one of the imported projects
 *   `http`    — call an API (the admin portal, a third-party service)
 *   `git`     — a read or a staging operation in a project, never a push
 *   `branch`  — a condition: route to one of several next steps
 *   `note`    — a label on the canvas; does nothing when the workflow runs
 */
export type StepKind = 'agent' | 'http' | 'git' | 'branch' | 'note';

export interface StepPosition {
  x: number;
  y: number;
}

export interface WorkflowStep {
  id: string;
  kind: StepKind;
  /** What the user called it. Shown on the canvas; never used as an identifier. */
  name: string;
  position: StepPosition;
  /**
   * Everything specific to this kind of step — a prompt and a project id for `agent`, a method and
   * a URL for `http`. Untyped on purpose: the editor validates a step against its own kind, and a
   * shared discriminated union here would have to be edited for every new kind.
   */
  config: Record<string, unknown>;
}

/**
 * A wire from one step to the next.
 *
 * `branchLabel` is how a condition's two sides are told apart — it names which output of `from` this
 * edge leaves by, and is absent for a step with only one.
 */
export interface WorkflowEdge {
  id: string;
  from: string;
  to: string;
  branchLabel?: string;
}

export interface WorkflowTrigger {
  kind: TriggerKind;
  config: Record<string, unknown>;
}

export interface Workflow {
  id: string;
  name: string;
  /** The user's own one-line note on what this workflow is for. May be empty. */
  description: string;
  version: number;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  edges: WorkflowEdge[];
  createdAt: string;
  updatedAt: string;
}

/** What the list endpoint returns: enough to draw a row without reading every graph. */
export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  stepCount: number;
  trigger: TriggerKind;
  updatedAt: string;
}

export function summarise(workflow: Workflow): WorkflowSummary {
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    stepCount: workflow.steps.length,
    trigger: workflow.trigger.kind,
    updatedAt: workflow.updatedAt
  };
}
