/**
 * Whether a graph the client sent is one this machine will store.
 *
 * Pure, and separate from the file IO in `server/workflows.ts`, so every rule here is testable
 * without touching a disk.
 *
 * WHY IT IS STRICT. A workflow file is read back and handed to an editor, and one day to a runner
 * that will act on repositories and call APIs. The caller is a page on localhost rather than the
 * open internet, but a graph is still the one piece of user data that arrives as a nested object —
 * so it is checked field by field, and whatever does not fit is refused with a sentence saying
 * which field it was. The alternative, trusting the editor, means a bug in the editor becomes a
 * corrupt file that the editor then cannot open.
 */
import {
  BRANCH_OUTPUTS,
  TRIGGER_ID,
  WORKFLOW_LIMITS,
  normaliseHookPath,
  type ScheduleTriggerConfig,
  type WebhookTriggerConfig,
  type BranchOutput,
  type GitOperation,
  type StepKind,
  type TriggerKind,
  type WorkflowEdge,
  type WorkflowGroup,
  type WorkflowStep,
  type WorkflowTrigger
} from '@shared/workflows';
import { parseCron } from '@shared/cron';

const STEP_KINDS: StepKind[] = ['agent', 'http', 'git', 'branch', 'note'];
const GIT_OPERATIONS: GitOperation[] = ['status', 'diff', 'stage-all', 'branch', 'commit', 'push', 'open-pr'];
const TRIGGER_KINDS: TriggerKind[] = ['manual', 'webhook', 'schedule'];

/**
 * Ids are opaque to the server and are never used to build a path — the workflow's own id is, and
 * that one is a UUID this process generated. This is a sanity check on shape, not a path guard.
 */
const ID = /^[a-z0-9][a-z0-9-]{2,63}$/i;

/** One step's config, serialised. Generous for a prompt, bounded so one node cannot hold a corpus. */
const CONFIG_BYTES = 16_000;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positionProblem(value: unknown, what: string): string | null {
  if (!isObject(value)) return `${what} needs a position.`;
  for (const axis of ['x', 'y'] as const) {
    const n = value[axis];
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > WORKFLOW_LIMITS.coordinate) {
      return `${what} has a position off the canvas.`;
    }
  }
  return null;
}

export function triggerProblem(value: unknown): string | null {
  if (!isObject(value)) return 'The trigger must be an object.';
  if (!TRIGGER_KINDS.includes(value.kind as TriggerKind)) return `Unknown trigger: ${String(value.kind)}.`;
  if (!isObject(value.config)) return 'The trigger needs a config object.';
  if (JSON.stringify(value.config).length > CONFIG_BYTES) return 'The trigger config is too large.';
  if (value.name !== undefined) {
    if (typeof value.name !== 'string' || value.name.length > WORKFLOW_LIMITS.stepName) {
      return `A trigger name can be at most ${WORKFLOW_LIMITS.stepName} characters.`;
    }
  }
  // A webhook path becomes a URL this server answers on, so it is checked here as well as in the
  // editor: an empty one is a workflow still being written, but a malformed one would be a route
  // nothing could ever reach.
  if (value.kind === 'webhook') {
    const config = value.config as WebhookTriggerConfig;
    if (config.path !== undefined && typeof config.path !== 'string') return 'A webhook path must be text.';
    if (config.path?.trim() && !normaliseHookPath(config.path)) {
      return 'A webhook path can hold letters, numbers, dashes, underscores and slashes, and must be at most 80 characters.';
    }
    if (config.secret !== undefined) {
      if (typeof config.secret !== 'string' || config.secret.length > WORKFLOW_LIMITS.secret) {
        return `A webhook secret can be at most ${WORKFLOW_LIMITS.secret} characters.`;
      }
    }
  }
  // A cron expression is now something a timer acts on, so it is checked on the way in. An empty
  // one is a workflow still being written; a malformed one would be a schedule that quietly never
  // fires, which is the worst thing a schedule can do.
  if (value.kind === 'schedule') {
    const config = value.config as ScheduleTriggerConfig;
    if (config.cron !== undefined && typeof config.cron !== 'string') return 'A cron expression must be text.';
    if (config.cron?.trim()) {
      const parsed = parseCron(config.cron);
      if ('problem' in parsed) return parsed.problem;
    }
  }
  return positionProblem(value.position, 'The trigger');
}

/**
 * Groups are layout, so this checks only that they are well formed and that every step points at
 * one that exists. Nothing here can affect a run — the runner does not read groups at all.
 */
export function groupsProblem(value: unknown, steps: unknown): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return 'groups must be a list.';
  if (value.length > WORKFLOW_LIMITS.groups) {
    return `A workflow can hold at most ${WORKFLOW_LIMITS.groups} groups.`;
  }

  const ids = new Set<string>();
  for (const group of value as WorkflowGroup[]) {
    if (!isObject(group)) return 'Each group must be an object.';
    if (typeof group.id !== 'string' || !ID.test(group.id)) return 'A group has an id this server will not store.';
    if (ids.has(group.id)) return `Two groups share the id "${group.id}".`;
    ids.add(group.id);
    if (typeof group.name !== 'string' || group.name.length > WORKFLOW_LIMITS.stepName) {
      return `A group name can be at most ${WORKFLOW_LIMITS.stepName} characters.`;
    }
    if (group.collapsed !== undefined && typeof group.collapsed !== 'boolean') {
      return `Group "${group.name}" has a collapsed that is not true or false.`;
    }
  }

  // A step pointing at a group that is not there would draw outside every box and belong to none.
  if (Array.isArray(steps)) {
    for (const step of steps as WorkflowStep[]) {
      if (step?.groupId === undefined) continue;
      if (typeof step.groupId !== 'string' || !ids.has(step.groupId)) {
        return `Step "${String(step.name)}" is in a group that does not exist.`;
      }
    }
  }
  return null;
}

export function stepsProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return 'steps must be a list.';
  if (value.length > WORKFLOW_LIMITS.steps) return `A workflow can hold at most ${WORKFLOW_LIMITS.steps} steps.`;

  const seen = new Set<string>();
  for (const step of value as WorkflowStep[]) {
    if (!isObject(step)) return 'Each step must be an object.';
    if (typeof step.id !== 'string' || !ID.test(step.id)) return 'A step has an id this server will not store.';
    if (step.id === TRIGGER_ID) return `"${TRIGGER_ID}" is the trigger's id and cannot be a step's.`;
    if (seen.has(step.id)) return `Two steps share the id "${step.id}".`;
    seen.add(step.id);
    if (!STEP_KINDS.includes(step.kind)) return `Unknown step kind: ${String(step.kind)}.`;
    if (typeof step.name !== 'string' || step.name.length > WORKFLOW_LIMITS.stepName) {
      return `A step name can be at most ${WORKFLOW_LIMITS.stepName} characters.`;
    }
    const where = positionProblem(step.position, `Step "${step.name}"`);
    if (where) return where;
    if (!isObject(step.config)) return `Step "${step.name}" needs a config object.`;
    if (JSON.stringify(step.config).length > CONFIG_BYTES) return `Step "${step.name}" carries too much config.`;
    // Retries make the runner loop, so the bound is enforced here and not only in the editor.
    const config = step.config as {
      retries?: unknown;
      operation?: unknown;
      message?: unknown;
      branch?: unknown;
      allowEmpty?: unknown;
    };
    const retries = config.retries;
    if (retries !== undefined) {
      if (typeof retries !== 'number' || !Number.isInteger(retries) || retries < 0 || retries > WORKFLOW_LIMITS.retries) {
        return `Step "${step.name}" asks for a number of retries between 0 and ${WORKFLOW_LIMITS.retries}.`;
      }
    }
    if (step.kind === 'git') {
      // The operation decides whether this step can write to a repository, so an unknown one is
      // refused here rather than quietly falling back to `status` in the runner.
      if (config.operation !== undefined && !GIT_OPERATIONS.includes(config.operation as GitOperation)) {
        return `Step "${step.name}" asks for a git operation this server does not have: ${String(config.operation)}.`;
      }
      if (typeof config.message === 'string' && config.message.length > WORKFLOW_LIMITS.message) {
        return `Step "${step.name}" has a message over ${WORKFLOW_LIMITS.message} characters.`;
      }
      if (typeof config.branch === 'string' && config.branch.length > WORKFLOW_LIMITS.branch) {
        return `Step "${step.name}" has a branch name over ${WORKFLOW_LIMITS.branch} characters.`;
      }
      if (config.allowEmpty !== undefined && typeof config.allowEmpty !== 'boolean') {
        return `Step "${step.name}" has an allowEmpty that is not true or false.`;
      }
    }
  }
  return null;
}

/** Edges are checked against the steps they claim to join, so a saved graph is never dangling. */
export function edgesProblem(value: unknown, steps: unknown): string | null {
  if (!Array.isArray(value)) return 'edges must be a list.';
  if (value.length > WORKFLOW_LIMITS.edges) {
    return `A workflow can hold at most ${WORKFLOW_LIMITS.edges} connections.`;
  }

  const ids = new Set<string>([TRIGGER_ID]);
  if (Array.isArray(steps)) for (const step of steps as WorkflowStep[]) if (isObject(step)) ids.add(step.id);

  const seen = new Set<string>();
  const pairs = new Set<string>();
  for (const edge of value as WorkflowEdge[]) {
    if (!isObject(edge)) return 'Each connection must be an object.';
    if (typeof edge.id !== 'string' || !ID.test(edge.id)) return 'A connection has an id this server will not store.';
    if (seen.has(edge.id)) return `Two connections share the id "${edge.id}".`;
    seen.add(edge.id);
    if (typeof edge.from !== 'string' || !ids.has(edge.from)) return 'A connection starts at a step that is not here.';
    if (typeof edge.to !== 'string' || !ids.has(edge.to)) return 'A connection ends at a step that is not here.';
    if (edge.from === edge.to) return 'A step cannot run itself.';
    if (edge.to === TRIGGER_ID) return 'Nothing runs before the trigger.';
    if (edge.branchLabel !== undefined && !BRANCH_OUTPUTS.includes(edge.branchLabel as BranchOutput)) {
      return 'A connection leaves a condition by its true or false output, or by neither.';
    }
    const pair = `${edge.from}→${edge.to}:${edge.branchLabel ?? ''}`;
    if (pairs.has(pair)) return 'Two connections join the same pair of steps the same way.';
    pairs.add(pair);
  }
  return null;
}

/**
 * Everything the canvas can send, checked together. Null when the graph is storable.
 *
 * `storedSteps` is what the file already holds: a patch may carry edges without steps, and those
 * edges still have to point at steps that exist — the ones already saved.
 */
export function graphProblem(
  patch: {
    trigger?: WorkflowTrigger | unknown;
    steps?: WorkflowStep[] | unknown;
    edges?: WorkflowEdge[] | unknown;
    groups?: WorkflowGroup[] | unknown;
  },
  storedSteps: WorkflowStep[] = [],
  storedGroups: WorkflowGroup[] = []
): string | null {
  if (patch.trigger !== undefined) {
    const problem = triggerProblem(patch.trigger);
    if (problem) return problem;
  }
  if (patch.steps !== undefined) {
    const problem = stepsProblem(patch.steps);
    if (problem) return problem;
  }
  if (patch.edges !== undefined) {
    // Checked against the steps in the same request when they are there, so the two cannot be
    // saved out of step with each other.
    const problem = edgesProblem(patch.edges, patch.steps ?? storedSteps);
    if (problem) return problem;
  }
  // Run when EITHER side is in the request, not only when `groups` is: steps carry the `groupId`,
  // so saving steps alone could otherwise leave one pointing at a group that was never stored.
  if (patch.groups !== undefined || patch.steps !== undefined) {
    const problem = groupsProblem(patch.groups ?? storedGroups, patch.steps ?? storedSteps);
    if (problem) return problem;
  }
  return null;
}
