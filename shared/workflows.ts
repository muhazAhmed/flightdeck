/**
 * What a workflow is, as stored on disk, sent over the wire, and drawn on the canvas.
 *
 * A workflow is a graph the user draws: a trigger, then steps that call a project, an HTTP API or a
 * condition, wired together. This file describes the SHAPE; `server/workflowRun.ts` executes it and
 * `shared/runs.ts` describes what came of it.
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
  /** A webhook secret. Long enough for anything a generator produces, short enough to be a header. */
  secret: 200,
  /** The most retries a step may be given. Past this it is not a retry, it is a loop. */
  retries: 5,
  /** A commit message, or a pull request title and body. */
  message: 2000,
  /** A branch name. git's own limit is the filesystem's; this is the limit of the readable. */
  branch: 200,
  headers: 20,
  headerField: 500,
  /** Boxes on one canvas. Past this they are not organising the graph, they are the graph. */
  groups: 20,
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

/** The same three, in the order they are offered. Listed once so a menu cannot drift from the type. */
export const TRIGGER_KINDS: readonly TriggerKind[] = ['manual', 'webhook', 'schedule'];

export interface ManualTriggerConfig {
  /** Optional note shown on the trigger node: what a person should know before starting it by hand. */
  note?: string;
}

export interface WebhookTriggerConfig {
  /**
   * What comes after `/hooks/`. Stored as the bare slug — `ticket-opened`, not the whole URL — so
   * the one thing a person has to get right is the part that identifies their workflow.
   */
  path?: string;
  /**
   * Checked against the `X-Flight-Deck-Secret` header, or `?secret=`, on every delivery. Optional,
   * because the port is bound to localhost; worth setting the moment a tunnel points at it.
   */
  secret?: string;
}

/** Everything a webhook is served under, so the URL is built in one place. */
export const WEBHOOK_PREFIX = '/hooks';

/**
 * The stored form of a webhook path, or null if it is not one.
 *
 * Shared because both halves need the same answer: the server matches a delivery against it, and
 * the editor shows the URL it will be delivered to. Lowercase, no slashes at either end, no `..`,
 * and a whole URL or a leading `/hooks/` is accepted and trimmed down — people paste back what
 * they were shown, and refusing that teaches nothing.
 */
export function normaliseHookPath(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let path = raw.trim().toLowerCase().replace(/^https?:\/\/[^/]+/, '');
  path = path.replace(/^\/+/, '');
  // The prefix is stripped before the trailing slash, so a pasted `/hooks/` with nothing after it
  // is nothing, while a path somebody deliberately called `hooks` survives.
  if (path.startsWith('hooks/')) path = path.slice('hooks/'.length);
  path = path.replace(/\/+$/, '');
  if (!path || path.includes('//') || path.includes('..')) return null;
  return /^[a-z0-9][a-z0-9/_-]{0,79}$/.test(path) ? path : null;
}

export interface ScheduleTriggerConfig {
  /**
   * A five-field cron expression, read in local time. Parsed by `shared/cron.ts`, checked on save,
   * and acted on by the timer in `server/schedule.ts` while Flight Deck is running.
   */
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
 * A box drawn around some steps so a graph reads as the few things it does, not as every step it
 * takes. Branch, stage, commit, push and open-pr are five steps and one idea; this is how the
 * canvas can say "Publish" without the five stopping being five.
 *
 * **A group does not run.** It is not a step, which is why it lives here and not in `steps`: the
 * runner never loads it, so no graph behaves differently for having one, and collapsing one cannot
 * change what happens. Edges are stored between STEPS always — a collapsed group only changes where
 * its members' edges are drawn, never which steps are joined.
 *
 * It has no position. A group is wherever its members are, so there is no second copy of the layout
 * to drift out of step with them, and nothing to fix up when a member moves.
 */
export interface WorkflowGroup {
  id: string;
  /** What the box is called. The one word the graph should read as from a distance. */
  name: string;
  /** Draw it as a single box and hide its members. Purely how it looks; the graph is unchanged. */
  collapsed?: boolean;
}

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
  /**
   * Which project this runs in. May be a TEMPLATE rather than a literal id, so a triage step can
   * choose the repository: `{{ steps.triage.output }}`. Whatever it resolves to is matched against
   * the stored project list by id and then by name; a value matching neither fails the step.
   *
   * It is never joined into a path. The path still comes from the stored project, so rule 5 holds:
   * a template can only ever select one of the projects you have already imported.
   */
  projectId?: string;
  prompt?: string;
  /**
   * Continue the project's workflow chat instead of starting a throwaway session.
   *
   * Off by default, which is the old behaviour: a fresh `--session-id` per step, nothing written to
   * the chat list. On, the step reuses one chat per project — created on first use, named after the
   * project, and resumed with `--resume` every run after that. What the agent learned about a
   * repository last time (how its migrations run, how its front end deploys) is still there the
   * next time, which is the whole point.
   *
   * The cost is real and worth stating: the conversation grows without bound, nothing prunes it, and
   * two workflows pointed at one project share it. It is a real entry in `state.chats` and readable
   * through `GET /api/chats?projectId=<id>`, but the Chat page only lists Flight Deck's own chats,
   * so there is no way to BROWSE it in the UI yet. That is a gap, not a decision.
   */
  continueProjectChat?: boolean;
  /** Empty or absent means the CLI's own default. */
  model?: string;
  permissionMode?: PermissionMode;
  /**
   * Extra attempts after a failure, 0 to `WORKFLOW_LIMITS.retries`. Offered on this kind and on
   * HTTP because those are the two that fail for reasons that pass: a rate limit, a service that
   * was restarting. A git read or a condition fails the same way every time, and a retry there
   * would only make the wait longer before you are told.
   */
  retries?: number;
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
  /** Extra attempts after a failure, 0 to `WORKFLOW_LIMITS.retries`. See `AgentStepConfig.retries`. */
  retries?: number;
}

/**
 * Git operations a workflow may ask for.
 *
 * The first three are reads and staging: always allowed, because none of them publishes anything or
 * loses work. The last four WRITE, and none of them runs unless the workflow they belong to has
 * `allowPush` armed — see the comment on `Workflow.allowPush` and the 2026-12-17 decision in
 * DECISIONS.md, which narrowed CLAUDE.md rule 6 to make them possible.
 *
 * Force-push, `reset --hard` and any other history rewrite are absent and stay absent. Arming a
 * workflow lets it publish work; it does not let it destroy work that cannot be got back. The list
 * is short on purpose: an operation that exists here is a promise the runner has to keep.
 */
export type GitOperation = 'status' | 'diff' | 'stage-all' | 'branch' | 'commit' | 'push' | 'open-pr';

/** The three reads, which any workflow may run. Everything else needs `allowPush`. */
export const SAFE_GIT_OPERATIONS: readonly GitOperation[] = ['status', 'diff', 'stage-all'];

export function gitOperationWrites(operation: GitOperation): boolean {
  return !SAFE_GIT_OPERATIONS.includes(operation);
}

export interface GitStepConfig {
  /** May be a template. See the note on `AgentStepConfig.projectId`. */
  projectId?: string;
  operation?: GitOperation;
  /**
   * `commit`: the commit message. `open-pr`: the pull request title, with anything after the first
   * blank line becoming the body. Ignored by every other operation. Templated, so a message can
   * carry the ticket it came from.
   */
  message?: string;
  /**
   * `branch`: the branch to create and switch to, created from wherever HEAD is. `push`: the branch
   * to push, defaulting to whatever is checked out. `open-pr`: the base to open against, defaulting
   * to the repository's default branch. Templated.
   */
  branch?: string;
  /**
   * `commit` only: commit even when nothing changed, as `git commit --allow-empty`.
   *
   * There is one real use for this and it is worth naming, because otherwise the option looks like
   * a way to litter a history. A deployment that is triggered by a push needs a commit to push;
   * when the thing you want redeployed has not changed, an empty commit is the only honest way to
   * ask for one. Off by default, because a `commit` step that silently commits nothing is a step
   * whose output stops meaning anything.
   */
  allowEmpty?: boolean;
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
  /**
   * The group this step is drawn inside, if any. Layout only — the runner never reads it, and a
   * step in a group runs exactly as it would outside one.
   */
  groupId?: string;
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
  /**
   * Whether this workflow's `git` steps may write: branch, commit, push and open a pull request.
   *
   * **Off unless you turn it on, per workflow, before the run.** It is persisted rather than asked
   * at start time because a schedule trigger fires with nobody at the keyboard to answer — a prompt
   * would mean the overnight case could never finish, which is the case it exists for.
   *
   * Armed, a workflow may push to any branch including the default one, and merge. That is the
   * owner's decision of 2026-12-17 (DECISIONS.md, "Workflow outputs vs. the no-push rule"), which
   * narrowed CLAUDE.md rule 6 from "never" to "not unless this is on". Force-push and `reset --hard`
   * stay out whatever this says: arming a workflow lets it publish work, not destroy it.
   */
  allowPush?: boolean;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  edges: WorkflowEdge[];
  /** Boxes drawn around steps. Absent on every workflow written before groups existed. */
  groups?: WorkflowGroup[];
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
