/**
 * What a workflow is, as stored on disk, sent over the wire, and drawn on the canvas.
 *
 * A workflow is a graph the user draws: a trigger, then steps that call a project, an HTTP API or a
 * condition, wired together. This file describes the SHAPE. The editor builds and validates against
 * it; the runner, which is not built yet, will read the same thing. A declared step kind is not an
 * implemented one — nothing here executes.
 *
 * One JSON file per workflow under the Flight Deck data directory. No database: this is one machine
 * and a handful of graphs, and a file is something the user can read, copy and version themselves.
 */
import type { PermissionMode } from './types';

/** Bumped when a stored file's shape changes in a way a reader must notice. */
export const WORKFLOW_VERSION = 1;

/**
 * Caps, in one place because both halves enforce them: the editor stops you before you type past
 * them, and the server refuses anything that got past the editor. They are generous for a human and
 * tight enough that one workflow file stays something you can open and read.
 */
export const WORKFLOW_LIMITS = {
  steps: 100,
  edges: 300,
  name: 80,
  description: 300,
  stepName: 60,
  /** Prompts and note text. */
  text: 8000,
  url: 2000,
  headers: 20,
  headerField: 500,
  /** How far from the origin a node may sit. Far enough to never notice; close enough to bound. */
  coordinate: 100_000
} as const;

/**
 * What starts a run.
 *
 * `manual` is the only one that needs nothing else to exist, which is why it is what a new workflow
 * gets — a workflow you cannot try until you have also configured a webhook is a workflow you
 * cannot try.
 */
export type TriggerKind = 'manual' | 'webhook' | 'schedule';

export interface ManualTriggerConfig {
  /** Optional note shown on the trigger node: what a person should know before starting it by hand. */
  note?: string;
}

export interface WebhookTriggerConfig {
  /** The path Flight Deck would listen on. Declared, not yet served. */
  path?: string;
  secret?: string;
}

export interface ScheduleTriggerConfig {
  /** A cron expression, kept as text: validating it belongs with the scheduler that will run it. */
  cron?: string;
}

export type TriggerConfig = ManualTriggerConfig | WebhookTriggerConfig | ScheduleTriggerConfig;

/**
 * The trigger is a node on the canvas, not a property in a side panel.
 *
 * Every graph has exactly one and it cannot be deleted, so it is stored here rather than in `steps`
 * — but it has a position, because a start you cannot move is a start that ends up behind something.
 */
export interface WorkflowTrigger {
  kind: TriggerKind;
  config: TriggerConfig;
  position: StepPosition;
  /**
   * What the user called this start, like any other node. Optional: an unnamed trigger falls back
   * to its kind ("Manual", "Webhook"), so older files and new workflows read fine without one.
   */
  name?: string;
}

/** The id edges use for the trigger. No step may claim it. */
export const TRIGGER_ID = 'trigger';

/**
 * What a step does. One kind per thing Flight Deck can actually drive or decide, so an unbuildable
 * node can never be dragged onto a canvas.
 */
export type StepKind = 'agent' | 'http' | 'git' | 'branch' | 'note';

export interface StepPosition {
  x: number;
  y: number;
}

/** Hand a prompt to a Claude session in one of the imported projects. */
export interface AgentStepConfig {
  projectId?: string;
  prompt?: string;
  /** Empty or absent means the CLI's own default. */
  model?: string;
  permissionMode?: PermissionMode;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpHeader {
  name: string;
  value: string;
}

/** Call an API: the admin portal that raised the ticket, or any third-party service. */
export interface HttpStepConfig {
  method?: HttpMethod;
  url?: string;
  headers?: HttpHeader[];
  body?: string;
}

/**
 * Git operations a workflow may ask for.
 *
 * Reads and staging only. Committing, pushing and switching branches are deliberately absent — see
 * CLAUDE.md rule 6 and the open decision in DECISIONS.md. The list is short on purpose: a kind that
 * exists here is a promise the runner will have to keep.
 */
export type GitOperation = 'status' | 'diff' | 'stage-all';

export interface GitStepConfig {
  projectId?: string;
  operation?: GitOperation;
}

/**
 * How a branch compares its two sides.
 *
 * Text comparisons, because everything a step produces arrives as text: an exit code, a diff, an
 * HTTP body. `matches` is a regular expression; the rest are literal.
 */
export type Comparator = 'equals' | 'not-equals' | 'contains' | 'matches' | 'is-empty' | 'is-not-empty';

/** Comparators that use only the left side, so the editor can hide the right-hand field. */
export const UNARY_COMPARATORS: Comparator[] = ['is-empty', 'is-not-empty'];

/**
 * A condition: one input, two outputs.
 *
 * `left` and `right` are templates — `{{ steps.review.output }}` — resolved when a run happens. The
 * editor does not resolve them and says so, rather than pretending to preview a value.
 */
export interface BranchStepConfig {
  left?: string;
  operator?: Comparator;
  right?: string;
}

/** A label on the canvas. Does nothing when the workflow runs, which is the point of it. */
export interface NoteStepConfig {
  text?: string;
}

interface StepBase {
  id: string;
  /** What the user called it. Shown on the canvas; never used as an identifier. */
  name: string;
  position: StepPosition;
}

export interface AgentStep extends StepBase {
  kind: 'agent';
  config: AgentStepConfig;
}
export interface HttpStep extends StepBase {
  kind: 'http';
  config: HttpStepConfig;
}
export interface GitStep extends StepBase {
  kind: 'git';
  config: GitStepConfig;
}
export interface BranchStep extends StepBase {
  kind: 'branch';
  config: BranchStepConfig;
}
export interface NoteStep extends StepBase {
  kind: 'note';
  config: NoteStepConfig;
}

/** Discriminated on `kind`, so a switch over a step's config is exhaustive and a new kind breaks the
 *  build in every place that has to handle it — which is exactly where you want to hear about it. */
export type WorkflowStep = AgentStep | HttpStep | GitStep | BranchStep | NoteStep;

/** Which way out of a branch an edge leaves by. Absent on every other kind, which has one output. */
export type BranchOutput = 'true' | 'false';

export const BRANCH_OUTPUTS: BranchOutput[] = ['true', 'false'];

export interface WorkflowEdge {
  id: string;
  /** A step id, or `TRIGGER_ID`. */
  from: string;
  to: string;
  /** Set only when `from` is a branch: which of its two outputs this edge leaves by. */
  branchLabel?: BranchOutput;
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

/** Where a new workflow's trigger sits: top-left of the canvas, with room above it for a header. */
export const DEFAULT_TRIGGER_POSITION: StepPosition = { x: 120, y: 160 };

/**
 * The step a palette click produces.
 *
 * Config starts with the defaults that are safe to assume and nothing else — an HTTP step with no
 * URL is incomplete and should look it, while an HTTP step that silently defaulted to GET somewhere
 * is a surprise waiting for the runner.
 */
export function newStepConfig(kind: StepKind): WorkflowStep['config'] {
  switch (kind) {
    case 'agent':
      return {};
    case 'http':
      return { method: 'GET', headers: [] };
    case 'git':
      return { operation: 'status' };
    case 'branch':
      return { operator: 'equals' };
    case 'note':
      return { text: '' };
  }
}

/** The word on the node and in the palette. One noun each; the config says the rest. */
export const STEP_LABELS: Record<StepKind, string> = {
  agent: 'Claude',
  http: 'HTTP request',
  git: 'Git',
  branch: 'Condition',
  note: 'Note'
};
