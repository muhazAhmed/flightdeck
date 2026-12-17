import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TRIGGER_POSITION, TRIGGER_ID, WORKFLOW_LIMITS } from '../shared/workflows.ts';
import {
  addStep,
  connect,
  connectionProblem,
  createStep,
  disconnect,
  graphWarnings,
  moveStep,
  nextStepName,
  reachableFrom,
  removeStep,
  updateConfig,
  type Graph
} from '../client/features/workflows/editor/graph.ts';

function emptyGraph(): Graph {
  return {
    trigger: { kind: 'manual', config: {}, position: { ...DEFAULT_TRIGGER_POSITION } },
    steps: [],
    edges: [],
    groups: []
  };
}

/** A graph with one step of each kind named in `kinds`, wired to nothing. */
function withSteps(kinds: Parameters<typeof createStep>[0][]): { graph: Graph; ids: string[] } {
  let graph = emptyGraph();
  const ids: string[] = [];
  for (const kind of kinds) {
    const step = createStep(kind, { x: 0, y: 0 }, graph.steps);
    graph = addStep(graph, step);
    ids.push(step.id);
  }
  return { graph, ids };
}

test('a second step of a kind is numbered, the first is not', () => {
  const { graph } = withSteps(['agent']);
  assert.equal(graph.steps[0]?.name, 'Claude');
  assert.equal(nextStepName('agent', graph.steps), 'Claude 2');
  // The number disambiguates; it is not an index, so a lone step of another kind stays unnumbered.
  assert.equal(nextStepName('http', graph.steps), 'HTTP request');
});

test('deleting a step takes its connections with it', () => {
  const { graph, ids } = withSteps(['agent', 'http']);
  const [first, second] = ids as [string, string];
  const wired = connect(connect(graph, TRIGGER_ID, first), first, second);
  assert.equal(wired.edges.length, 2);

  // An edge pointing at a step that is gone is not something the runner could ever run, so it goes
  // too — this is the bug that would otherwise only surface on the day a run is attempted.
  const pruned = removeStep(wired, first);
  assert.equal(pruned.steps.length, 1);
  assert.equal(pruned.edges.length, 0);
});

test('a note has no ports, in either direction', () => {
  const { graph, ids } = withSteps(['note', 'agent']);
  const [note, agent] = ids as [string, string];
  assert.match(connectionProblem(graph, note, agent) ?? '', /note/i);
  assert.match(connectionProblem(graph, agent, note) ?? '', /note/i);
  // And the refusal is real, not advisory.
  assert.equal(connect(graph, agent, note).edges.length, 0);
});

test('a condition is only left by a labelled output, and nothing else may claim one', () => {
  const { graph, ids } = withSteps(['branch', 'agent']);
  const [branch, agent] = ids as [string, string];

  assert.match(connectionProblem(graph, branch, agent) ?? '', /true or false/i);
  assert.equal(connectionProblem(graph, branch, agent, 'true'), null);
  assert.match(connectionProblem(graph, agent, branch, 'true') ?? '', /only a condition/i);

  // Both sides of the same condition may reach the same step: "either way, do this" is a real shape.
  const both = connect(connect(graph, branch, agent, 'true'), branch, agent, 'false');
  assert.equal(both.edges.length, 2);
  // The same side twice is not.
  assert.equal(connect(both, branch, agent, 'true').edges.length, 2);
});

test('nothing runs before the trigger, and nothing runs itself', () => {
  const { graph, ids } = withSteps(['agent']);
  const [agent] = ids as [string];
  assert.match(connectionProblem(graph, agent, TRIGGER_ID) ?? '', /before the trigger/i);
  assert.match(connectionProblem(graph, agent, agent) ?? '', /itself/i);
});

test('moving the trigger moves the trigger, not a step', () => {
  const { graph, ids } = withSteps(['agent']);
  const [agent] = ids as [string];
  const moved = moveStep(graph, TRIGGER_ID, { x: 40, y: 80 });
  assert.deepEqual(moved.trigger.position, { x: 40, y: 80 });
  assert.deepEqual(moved.steps[0]?.position, { x: 0, y: 0 });

  const movedStep = moveStep(moved, agent, { x: 16, y: 24 });
  assert.deepEqual(movedStep.steps[0]?.position, { x: 16, y: 24 });
  assert.deepEqual(movedStep.trigger.position, { x: 40, y: 80 });
});

test('reachability follows edges and survives a cycle', () => {
  const { graph, ids } = withSteps(['agent', 'http', 'git']);
  const [a, b, c] = ids as [string, string, string];
  // a → b → c → a. A loop is allowed: "try again" is a workflow, not a mistake, so the graph must
  // not hang while deciding what a run could reach.
  const looped = connect(connect(connect(connect(graph, TRIGGER_ID, a), a, b), b, c), c, a);
  const reachable = reachableFrom(looped, TRIGGER_ID);
  assert.deepEqual([...reachable].sort(), [TRIGGER_ID, a, b, c].sort());
});

test('a step nothing leads to is called out, and a note never is', () => {
  const { graph, ids } = withSteps(['agent', 'note']);
  const [agent] = ids as [string];
  const messages = graphWarnings(graph);
  assert.ok(messages.some((w) => w.stepId === agent && /never reach/i.test(w.message)));
  // A note is decoration. Warning that nothing leads to a label would be noise on every graph.
  assert.ok(!messages.some((w) => w.stepId === graph.steps[1]?.id));
});

test('a condition is only told off for a missing side when exactly one is missing', () => {
  const { graph, ids } = withSteps(['branch', 'agent']);
  const [branch, agent] = ids as [string, string];
  const wired = connect(graph, TRIGGER_ID, branch);

  // Neither side wired: the step is plainly unfinished and the config warnings already say so.
  assert.ok(!graphWarnings(wired).some((w) => /wired to its/.test(w.message)));

  const half = connect(wired, branch, agent, 'true');
  const warning = graphWarnings(half).find((w) => /wired to its/.test(w.message));
  assert.ok(warning, 'a half-wired condition is the case worth naming');
  assert.match(warning.message, /false/);
});

test('config warnings name the one thing that is missing', () => {
  const { graph, ids } = withSteps(['agent']);
  const [agent] = ids as [string];
  const wired = connect(graph, TRIGGER_ID, agent);
  assert.ok(graphWarnings(wired).some((w) => /no project/i.test(w.message)));
  assert.ok(graphWarnings(wired).some((w) => /no prompt/i.test(w.message)));

  const filled = updateConfig(updateConfig(wired, agent, { projectId: 'app' }), agent, { prompt: 'Fix the test' });
  assert.equal(graphWarnings(filled).length, 0);
});

test('a comparator that needs no right-hand side does not ask for one', () => {
  const { graph, ids } = withSteps(['branch']);
  const [branch] = ids as [string];
  const wired = updateConfig(connect(graph, TRIGGER_ID, branch), branch, { left: '{{ steps.a.output }}' });

  const needsRight = updateConfig(wired, branch, { operator: 'equals' });
  assert.ok(graphWarnings(needsRight).some((w) => /compare against/i.test(w.message)));

  const unary = updateConfig(wired, branch, { operator: 'is-empty' });
  assert.ok(!graphWarnings(unary).some((w) => /compare against/i.test(w.message)));
});

test('disconnect removes one connection and leaves the rest', () => {
  const { graph, ids } = withSteps(['agent', 'http']);
  const [a, b] = ids as [string, string];
  const wired = connect(connect(graph, TRIGGER_ID, a), a, b);
  const edgeId = wired.edges[1]?.id as string;
  const cut = disconnect(wired, edgeId);
  assert.equal(cut.edges.length, 1);
  assert.equal(cut.edges[0]?.from, TRIGGER_ID);
});

test('the caps are enforced where the editing happens, not only at the server', () => {
  let graph = emptyGraph();
  for (let i = 0; i < WORKFLOW_LIMITS.steps + 5; i++) {
    graph = addStep(graph, createStep('note', { x: i, y: 0 }, graph.steps));
  }
  assert.equal(graph.steps.length, WORKFLOW_LIMITS.steps);
});
