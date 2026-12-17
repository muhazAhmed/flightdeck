/**
 * Groups, and the one promise they have to keep.
 *
 * A group is a box drawn around some steps so a graph reads as the few things it does. It is
 * layout: the runner never loads it. These tests exist to hold that line — if collapsing a group
 * ever changed `edges`, or deleting one ever took its steps with it, a drawing decision would have
 * become a behaviour change, which is the one thing a container must never be.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TRIGGER_POSITION, TRIGGER_ID } from '../shared/workflows.ts';
import {
  addGroup,
  addStep,
  connect,
  createGroup,
  createStep,
  edgeAnchor,
  edgeVisible,
  groupById,
  removeGroup,
  removeStep,
  setGroupCollapsed,
  setStepGroup,
  stepHidden,
  stepsInGroup,
  type Graph
} from '../client/features/workflows/editor/graph.ts';
import { COLLAPSED_GROUP_SIZE, GROUP_HEADER, GROUP_PADDING, groupBox } from '../client/features/workflows/editor/geometry.ts';

/**
 * Trigger → a → b → c, with b and c in a group called "Publish".
 *
 * The shape that matters: one edge in from outside, one edge entirely inside, and the group is not
 * the start or the end of the graph.
 */
function publishGraph(): { graph: Graph; a: string; b: string; c: string; group: string } {
  let graph: Graph = {
    trigger: { kind: 'manual', config: {}, position: { ...DEFAULT_TRIGGER_POSITION } },
    steps: [],
    edges: [],
    groups: []
  };
  const a = createStep('agent', { x: 0, y: 0 }, graph.steps);
  graph = addStep(graph, a);
  const b = createStep('git', { x: 300, y: 0 }, graph.steps);
  graph = addStep(graph, b);
  const c = createStep('git', { x: 600, y: 0 }, graph.steps);
  graph = addStep(graph, c);

  graph = connect(graph, TRIGGER_ID, a.id);
  graph = connect(graph, a.id, b.id);
  graph = connect(graph, b.id, c.id);

  const group = createGroup('Publish');
  graph = addGroup(graph, group);
  graph = setStepGroup(graph, b.id, group.id);
  graph = setStepGroup(graph, c.id, group.id);
  return { graph, a: a.id, b: b.id, c: c.id, group: group.id };
}

test('collapsing a group changes no edge and no step', () => {
  const { graph, group } = publishGraph();
  const collapsed = setGroupCollapsed(graph, group, true);
  // Deep equality on both, because this is the whole argument for groups being safe.
  assert.deepEqual(collapsed.edges, graph.edges);
  assert.deepEqual(collapsed.steps, graph.steps);
  assert.deepEqual(setGroupCollapsed(collapsed, group, false).groups, graph.groups);
});

test('a step in a collapsed group is drawn as the group, not as itself', () => {
  const { graph, a, b, group } = publishGraph();
  assert.deepEqual(edgeAnchor(graph, b), { kind: 'step', id: b }, 'expanded, a step is its own anchor');

  const collapsed = setGroupCollapsed(graph, group, true);
  assert.deepEqual(edgeAnchor(collapsed, b), { kind: 'group', id: group });
  assert.deepEqual(edgeAnchor(collapsed, a), { kind: 'step', id: a }, 'a step outside is unaffected');
  assert.equal(stepHidden(collapsed, b), true);
  assert.equal(stepHidden(collapsed, a), false);
});

test('an edge inside a collapsed group is hidden; one crossing its wall is not', () => {
  const { graph, a, b, c, group } = publishGraph();
  const collapsed = setGroupCollapsed(graph, group, true);

  const inside = collapsed.edges.find((edge) => edge.from === b && edge.to === c);
  const crossing = collapsed.edges.find((edge) => edge.from === a && edge.to === b);
  assert.ok(inside && crossing);
  assert.equal(edgeVisible(collapsed, inside), false, 'a line from a box to itself says nothing');
  assert.equal(edgeVisible(collapsed, crossing), true);

  // Expanded, every edge is drawn again.
  for (const edge of graph.edges) assert.equal(edgeVisible(graph, edge), true);
});

test('an edge from the trigger is always drawn', () => {
  const { graph, group } = publishGraph();
  const collapsed = setGroupCollapsed(graph, group, true);
  const fromTrigger = collapsed.edges.find((edge) => edge.from === TRIGGER_ID);
  assert.ok(fromTrigger);
  assert.equal(edgeVisible(collapsed, fromTrigger), true);
});

test('deleting a group keeps every step that was in it', () => {
  const { graph, b, c, group } = publishGraph();
  const after = removeGroup(graph, group);

  assert.equal(groupById(after, group), undefined);
  assert.equal(after.steps.length, graph.steps.length, 'no step was deleted with the box');
  assert.deepEqual(after.edges, graph.edges, 'and no edge was either');
  for (const id of [b, c]) {
    const step = after.steps.find((s) => s.id === id);
    assert.ok(step);
    assert.equal('groupId' in step, false, 'the key is dropped, not left undefined');
  }
});

test('a step can be taken out of a group without leaving the key behind', () => {
  const { graph, b, group } = publishGraph();
  assert.equal(stepsInGroup(graph, group).length, 2);

  const after = setStepGroup(graph, b, null);
  assert.equal(stepsInGroup(after, group).length, 1);
  const step = after.steps.find((s) => s.id === b);
  assert.ok(step);
  assert.equal('groupId' in step, false);
});

test('a group has no position of its own: its box follows its members', () => {
  const members = [
    { x: 100, y: 100, width: 240, height: 80 },
    { x: 400, y: 200, width: 240, height: 80 }
  ];
  const expanded = groupBox(members, false);
  assert.ok(expanded);
  // Bounds are x 100..640, y 100..280. The header sits above the padding.
  assert.deepEqual(expanded, {
    x: 100 - GROUP_PADDING,
    y: 100 - GROUP_PADDING - GROUP_HEADER,
    width: 540 + GROUP_PADDING * 2,
    height: 180 + GROUP_PADDING * 2 + GROUP_HEADER
  });

  // Collapsed keeps the same top-left, so collapsing does not shove the canvas about.
  const collapsed = groupBox(members, true);
  assert.ok(collapsed);
  assert.equal(collapsed.x, expanded.x);
  assert.equal(collapsed.y, expanded.y);
  assert.deepEqual({ width: collapsed.width, height: collapsed.height }, COLLAPSED_GROUP_SIZE);
});

test('an empty group has no box rather than one at the origin', () => {
  assert.equal(groupBox([], false), null);
  assert.equal(groupBox([], true), null);
});

test('a group that loses its last member goes with it', () => {
  // Because it could not be drawn, and a box nobody can see is a box nobody can delete — it would
  // sit in the file counting against the limit with no way to reach it.
  const { graph, b, c, group } = publishGraph();

  const oneLeft = setStepGroup(graph, b, null);
  assert.ok(groupById(oneLeft, group), 'still has a member, so it stays');

  const noneLeft = setStepGroup(oneLeft, c, null);
  assert.equal(groupById(noneLeft, group), undefined);
  assert.equal(noneLeft.steps.length, graph.steps.length, 'and the steps are all still there');
});

test('deleting the last step in a group takes the empty box too', () => {
  const { graph, b, c, group } = publishGraph();
  const after = removeStep(removeStep(graph, b), c);
  assert.equal(groupById(after, group), undefined);
});

test('a group is allowed to be empty between being made and being filled', () => {
  // The palette creates the box and puts the first step in it as one change. If `addGroup` pruned,
  // the group would be gone before the step could be assigned to it.
  const { graph } = publishGraph();
  const fresh = createGroup('Later');
  const added = addGroup(graph, fresh);
  assert.ok(groupById(added, fresh.id));
});
