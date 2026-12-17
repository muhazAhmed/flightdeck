/**
 * Every change a graph can undergo, as pure functions over the graph.
 *
 * The editor's state is one `Graph` object and these are the only things that produce a new one —
 * which is what makes undo a stack of snapshots instead of a pile of inverse operations, and what
 * lets the rules below ("a note has no ports", "a branch leaves by a labelled output") be tested
 * without a canvas.
 */
import {
  BRANCH_OUTPUTS,
  DEFAULT_TRIGGER_POSITION,
  STEP_LABELS,
  TRIGGER_ID,
  UNARY_COMPARATORS,
  WORKFLOW_LIMITS,
  newStepConfig,
  type BranchOutput,
  type StepKind,
  type StepPosition,
  type Workflow,
  type WorkflowEdge,
  type WorkflowGroup,
  type WorkflowStep,
  type WorkflowTrigger
} from '@shared/workflows';

/** The part of a workflow the canvas owns. Name and description are edited elsewhere. */
export interface Graph {
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  edges: WorkflowEdge[];
  groups: WorkflowGroup[];
}

export function graphOf(workflow: Workflow): Graph {
  return {
    trigger: workflow.trigger ?? { kind: 'manual', config: {}, position: DEFAULT_TRIGGER_POSITION },
    steps: workflow.steps,
    edges: workflow.edges,
    groups: workflow.groups ?? []
  };
}

/**
 * Ids are generated here and are opaque.
 *
 * `crypto.randomUUID` where it exists, which is everywhere this app runs, with a counter fallback
 * so a test or an insecure context cannot crash the editor. They never reach a filesystem path —
 * the server validates their shape anyway (see server/routes/workflows.ts).
 */
let counter = 0;
export function newId(prefix: string): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}${(counter++).toString(36)}`;
  return `${prefix}-${random}`;
}

/**
 * "Claude", then "Claude 2" — the name a step gets before anyone renames it.
 *
 * Numbered only when it has to be: a graph with one of each kind reads better without "1" after
 * every name, and the number is a disambiguator rather than an index.
 */
export function nextStepName(kind: StepKind, steps: WorkflowStep[]): string {
  const base = STEP_LABELS[kind];
  const taken = new Set(steps.map((step) => step.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function createStep(kind: StepKind, position: StepPosition, steps: WorkflowStep[]): WorkflowStep {
  // The cast is the one place the union is assembled; `newStepConfig` is keyed by the same `kind`,
  // so the pairing is correct by construction and wrong only if that function is edited carelessly.
  return {
    id: newId('step'),
    kind,
    name: nextStepName(kind, steps),
    position,
    config: newStepConfig(kind)
  } as WorkflowStep;
}

export function addStep(graph: Graph, step: WorkflowStep): Graph {
  if (graph.steps.length >= WORKFLOW_LIMITS.steps) return graph;
  return { ...graph, steps: [...graph.steps, step] };
}

/** Removing a step takes its edges with it: an edge to nothing is not a thing the runner could run. */
export function removeStep(graph: Graph, id: string): Graph {
  return pruneEmptyGroups({
    ...graph,
    steps: graph.steps.filter((step) => step.id !== id),
    edges: graph.edges.filter((edge) => edge.from !== id && edge.to !== id)
  });
}

export function moveStep(graph: Graph, id: string, position: StepPosition): Graph {
  if (id === TRIGGER_ID) return { ...graph, trigger: { ...graph.trigger, position } };
  return {
    ...graph,
    steps: graph.steps.map((step) => (step.id === id ? { ...step, position } : step))
  };
}

export function renameStep(graph: Graph, id: string, name: string): Graph {
  return {
    ...graph,
    steps: graph.steps.map((step) => (step.id === id ? { ...step, name: name.slice(0, WORKFLOW_LIMITS.stepName) } : step))
  };
}

/** Patch one step's config. Typed loosely here on purpose — the Inspector narrows by kind and is
 *  where a field name is checked against the config it belongs to. */
export function updateConfig(graph: Graph, id: string, patch: Record<string, unknown>): Graph {
  return {
    ...graph,
    steps: graph.steps.map((step) =>
      step.id === id ? ({ ...step, config: { ...step.config, ...patch } } as WorkflowStep) : step
    )
  };
}

export function updateTrigger(graph: Graph, patch: Partial<WorkflowTrigger>): Graph {
  return { ...graph, trigger: { ...graph.trigger, ...patch } };
}

export function stepById(graph: Graph, id: string): WorkflowStep | undefined {
  return graph.steps.find((step) => step.id === id);
}

// ─── Groups ─────────────────────────────────────────────────────────────────
//
// Everything below is layout. None of it touches `edges`, which is the whole safety argument for
// groups: whatever is collapsed or expanded, the steps that are joined are the same steps, so a
// graph cannot run differently for how it is drawn.

export function createGroup(name: string): WorkflowGroup {
  return { id: newId('group'), name: name.slice(0, WORKFLOW_LIMITS.stepName) };
}

export function addGroup(graph: Graph, group: WorkflowGroup): Graph {
  if (graph.groups.length >= WORKFLOW_LIMITS.groups) return graph;
  return { ...graph, groups: [...graph.groups, group] };
}

/**
 * Deleting a group deletes the box, never the steps inside it.
 *
 * A container that takes its contents with it is a trap: the undo is there, but the moment of
 * thinking you have lost five configured steps is not worth the convenience. They are simply no
 * longer in a group.
 */
export function removeGroup(graph: Graph, id: string): Graph {
  return {
    ...graph,
    groups: graph.groups.filter((group) => group.id !== id),
    steps: graph.steps.map((step) => (step.groupId === id ? omitGroup(step) : step))
  };
}

export function renameGroup(graph: Graph, id: string, name: string): Graph {
  return {
    ...graph,
    groups: graph.groups.map((group) =>
      group.id === id ? { ...group, name: name.slice(0, WORKFLOW_LIMITS.stepName) } : group
    )
  };
}

/**
 * Expanding drops the key rather than storing `false`, so collapsing and expanding again leaves the
 * file exactly as it was. Open is the absence of a decision, not a decision to be open.
 */
export function setGroupCollapsed(graph: Graph, id: string, collapsed: boolean): Graph {
  return {
    ...graph,
    groups: graph.groups.map((group) => {
      if (group.id !== id) return group;
      if (collapsed) return { ...group, collapsed: true };
      const { collapsed: _was, ...rest } = group;
      return rest;
    })
  };
}

/** Put a step in a group, or with `null` take it out of whichever one it was in. */
export function setStepGroup(graph: Graph, stepId: string, groupId: string | null): Graph {
  return pruneEmptyGroups({
    ...graph,
    steps: graph.steps.map((step) => {
      if (step.id !== stepId) return step;
      return groupId === null ? omitGroup(step) : ({ ...step, groupId } as WorkflowStep);
    })
  });
}

/**
 * Drop groups that have no members left.
 *
 * A group is wherever its members are, so one with none has nowhere to be: it cannot be drawn, and
 * a box you cannot see is a box you cannot delete — it would sit in the file counting against the
 * limit with no way to reach it. Taking the last step out of a group therefore removes the box,
 * which is what the canvas already shows, and undo puts it back.
 *
 * Run only where a group can BECOME empty. `addGroup` deliberately does not prune, because a group
 * is empty for the moment between being created and being given its first step.
 */
function pruneEmptyGroups(graph: Graph): Graph {
  const used = new Set(graph.steps.map((step) => step.groupId).filter(Boolean));
  if (graph.groups.every((group) => used.has(group.id))) return graph;
  return { ...graph, groups: graph.groups.filter((group) => used.has(group.id)) };
}

/** Dropped rather than set to undefined, so a stored workflow has no empty keys in it. */
function omitGroup(step: WorkflowStep): WorkflowStep {
  const { groupId: _groupId, ...rest } = step;
  return rest as WorkflowStep;
}

export function groupById(graph: Graph, id: string): WorkflowGroup | undefined {
  return graph.groups.find((group) => group.id === id);
}

export function stepsInGroup(graph: Graph, id: string): WorkflowStep[] {
  return graph.steps.filter((step) => step.groupId === id);
}

/** The group a step is drawn inside, but only while that group is collapsed. */
function collapsedGroupOf(graph: Graph, stepId: string): WorkflowGroup | undefined {
  const step = stepById(graph, stepId);
  if (!step?.groupId) return undefined;
  const group = groupById(graph, step.groupId);
  return group?.collapsed ? group : undefined;
}

/** A step inside a collapsed group is not drawn; the group is drawn in its place. */
export function stepHidden(graph: Graph, stepId: string): boolean {
  return collapsedGroupOf(graph, stepId) !== undefined;
}

/**
 * What an edge's end is actually drawn against.
 *
 * A step inside a collapsed group resolves to the group, so edges from the rest of the graph
 * arrive at the one box the user can see rather than at a node that is not on screen. The edge
 * itself is untouched — this only answers where to put the line.
 */
export type EdgeAnchor = { kind: 'step'; id: string } | { kind: 'group'; id: string };

export function edgeAnchor(graph: Graph, stepId: string): EdgeAnchor {
  const group = collapsedGroupOf(graph, stepId);
  return group ? { kind: 'group', id: group.id } : { kind: 'step', id: stepId };
}

/**
 * Whether an edge is drawn at all.
 *
 * An edge between two steps in the same collapsed group would be a line from a box to itself, so
 * it is hidden while that group is shut. It still exists and still runs.
 */
export function edgeVisible(graph: Graph, edge: WorkflowEdge): boolean {
  if (edge.from === TRIGGER_ID) return true;
  const from = collapsedGroupOf(graph, edge.from);
  const to = collapsedGroupOf(graph, edge.to);
  return !(from !== undefined && from.id === to?.id);
}

/** A note is decoration: it has no ports, so nothing can be wired to or from it. */
export function hasPorts(graph: Graph, id: string): boolean {
  if (id === TRIGGER_ID) return true;
  return stepById(graph, id)?.kind !== 'note';
}

/**
 * Why this connection is refused, or null when it is allowed.
 *
 * A sentence rather than a boolean, because the canvas shows it: a port that simply refuses to
 * connect teaches nothing, and every one of these rules has a reason the user cannot guess.
 */
export function connectionProblem(
  graph: Graph,
  from: string,
  to: string,
  branchLabel?: BranchOutput
): string | null {
  if (from === to) return 'A step cannot run itself.';
  if (to === TRIGGER_ID) return 'Nothing runs before the trigger.';
  if (!hasPorts(graph, from) || !hasPorts(graph, to)) return 'A note is a label on the canvas; nothing runs through it.';
  if (from !== TRIGGER_ID && !stepById(graph, from)) return 'That step is gone.';
  if (!stepById(graph, to)) return 'That step is gone.';

  const source = stepById(graph, from);
  if (source?.kind === 'branch' && !branchLabel) return 'Drag from the condition’s true or false output.';
  if (source?.kind !== 'branch' && branchLabel) return 'Only a condition has two outputs.';

  const duplicate = graph.edges.some(
    (edge) => edge.from === from && edge.to === to && edge.branchLabel === branchLabel
  );
  if (duplicate) return 'Those two are already connected.';
  if (graph.edges.length >= WORKFLOW_LIMITS.edges) return 'This workflow has as many connections as it can hold.';
  return null;
}

/** Connects, or returns the graph untouched when `connectionProblem` would refuse. */
export function connect(graph: Graph, from: string, to: string, branchLabel?: BranchOutput): Graph {
  if (connectionProblem(graph, from, to, branchLabel)) return graph;
  const edge: WorkflowEdge = { id: newId('edge'), from, to, ...(branchLabel ? { branchLabel } : {}) };
  return { ...graph, edges: [...graph.edges, edge] };
}

export function disconnect(graph: Graph, edgeId: string): Graph {
  return { ...graph, edges: graph.edges.filter((edge) => edge.id !== edgeId) };
}

/**
 * What is wrong with this graph, in the user's words.
 *
 * Shown in the editor as it is drawn rather than saved up for a run that cannot happen yet: a
 * half-wired graph is the normal state of one being built, so these are notes, never errors, and
 * nothing is blocked by them.
 */
export interface GraphWarning {
  stepId: string;
  message: string;
}

export function graphWarnings(graph: Graph): GraphWarning[] {
  const warnings: GraphWarning[] = [];
  const reachable = reachableFrom(graph, TRIGGER_ID);

  for (const step of graph.steps) {
    if (step.kind === 'note') continue;

    if (!reachable.has(step.id)) {
      warnings.push({ stepId: step.id, message: 'Nothing leads here, so a run would never reach it.' });
    }

    if (step.kind === 'branch') {
      const taken = new Set(
        graph.edges.filter((edge) => edge.from === step.id).map((edge) => edge.branchLabel)
      );
      const missing = BRANCH_OUTPUTS.filter((output) => !taken.has(output));
      if (missing.length === 1) {
        warnings.push({ stepId: step.id, message: `Nothing is wired to its ${missing[0]} output.` });
      }
      if (!step.config.operator) warnings.push({ stepId: step.id, message: 'No comparison chosen.' });
      else if (!step.config.left?.trim()) warnings.push({ stepId: step.id, message: 'Nothing to compare.' });
      else if (!UNARY_COMPARATORS.includes(step.config.operator) && !step.config.right?.trim()) {
        warnings.push({ stepId: step.id, message: 'Nothing to compare against.' });
      }
    }

    if (step.kind === 'agent') {
      if (!step.config.projectId) warnings.push({ stepId: step.id, message: 'No project chosen.' });
      if (!step.config.prompt?.trim()) warnings.push({ stepId: step.id, message: 'No prompt written.' });
    }

    if (step.kind === 'http' && !step.config.url?.trim()) {
      warnings.push({ stepId: step.id, message: 'No URL.' });
    }

    if (step.kind === 'git' && !step.config.projectId) {
      warnings.push({ stepId: step.id, message: 'No project chosen.' });
    }
  }

  return warnings;
}

/** Every node a run could get to, following edges from `start`. Cycle-safe. */
export function reachableFrom(graph: Graph, start: string): Set<string> {
  const seen = new Set<string>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const edge of graph.edges) {
      if (edge.from === current && !seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return seen;
}
