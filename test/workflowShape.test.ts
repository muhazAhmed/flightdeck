import test from 'node:test';
import assert from 'node:assert/strict';
import { TRIGGER_ID, WORKFLOW_LIMITS, type WorkflowStep } from '../shared/workflows.ts';
import { edgesProblem, graphProblem, stepsProblem, triggerProblem } from '../server/workflowShape.ts';

const step = (id: string, extra: Partial<WorkflowStep> = {}): WorkflowStep =>
  ({ id, kind: 'agent', name: 'Claude', position: { x: 0, y: 0 }, config: {}, ...extra }) as WorkflowStep;

test('a well-formed graph is accepted', () => {
  assert.equal(
    graphProblem({
      trigger: { kind: 'manual', config: {}, position: { x: 0, y: 0 } },
      steps: [step('step-a'), step('step-b')],
      edges: [{ id: 'edge-1', from: TRIGGER_ID, to: 'step-a' }, { id: 'edge-2', from: 'step-a', to: 'step-b' }]
    }),
    null
  );
});

test('an edge pointing at a step that is not there is refused', () => {
  /*
   * WHY THIS MATTERS: the editor is the only caller today, so this can only be reached by a bug in
   * it — and the cost of letting that bug through is a file the editor cannot reopen. Refusing the
   * write keeps the damage in the tab that caused it.
   */
  const problem = graphProblem({
    steps: [step('step-a')],
    edges: [{ id: 'edge-1', from: 'step-a', to: 'step-ghost' }]
  });
  assert.match(problem ?? '', /not here/i);
});

test('edges sent without steps are checked against the stored ones', () => {
  const stored = [step('step-a'), step('step-b')];
  assert.equal(graphProblem({ edges: [{ id: 'edge-1', from: 'step-a', to: 'step-b' }] }, stored), null);
  assert.match(
    graphProblem({ edges: [{ id: 'edge-1', from: 'step-a', to: 'step-z' }] }, stored) ?? '',
    /not here/i
  );
});

test('the trigger is a node with a kind, a config and a place to sit', () => {
  assert.match(triggerProblem({ kind: 'cron', config: {}, position: { x: 0, y: 0 } }) ?? '', /unknown trigger/i);
  assert.match(triggerProblem({ kind: 'manual', config: {} }) ?? '', /position/i);
  assert.match(
    triggerProblem({ kind: 'manual', config: {}, position: { x: 1e9, y: 0 } }) ?? '',
    /off the canvas/i
  );
  assert.equal(triggerProblem({ kind: 'webhook', config: { path: '/hooks/x' }, position: { x: 8, y: 8 } }), null);
});

test('a step may not claim the trigger’s id, or another step’s', () => {
  assert.match(stepsProblem([step(TRIGGER_ID)]) ?? '', /trigger/i);
  assert.match(stepsProblem([step('step-a'), step('step-a')]) ?? '', /share the id/i);
});

test('positions must be real numbers on a bounded canvas', () => {
  assert.match(stepsProblem([step('step-a', { position: { x: NaN, y: 0 } })]) ?? '', /off the canvas/i);
  assert.match(
    stepsProblem([step('step-a', { position: { x: WORKFLOW_LIMITS.coordinate + 1, y: 0 } })]) ?? '',
    /off the canvas/i
  );
});

test('an unknown step kind is refused, because the runner would have to invent it', () => {
  assert.match(stepsProblem([step('step-a', { kind: 'deploy' } as never)]) ?? '', /unknown step kind/i);
});

test('a step cannot carry a corpus', () => {
  const huge = step('step-a', { config: { prompt: 'x'.repeat(20_000) } } as never);
  assert.match(stepsProblem([huge]) ?? '', /too much config/i);
});

test('the counts are capped', () => {
  const many = Array.from({ length: WORKFLOW_LIMITS.steps + 1 }, (_, i) => step(`step-${i}`));
  assert.match(stepsProblem(many) ?? '', /at most/i);

  const steps = [step('step-a'), step('step-b')];
  const edges = Array.from({ length: WORKFLOW_LIMITS.edges + 1 }, (_, i) => ({
    id: `edge-${i}`,
    from: 'step-a',
    to: 'step-b'
  }));
  assert.match(edgesProblem(edges, steps) ?? '', /at most/i);
});

test('the rules the canvas enforces are enforced again here', () => {
  const steps = [step('step-a'), step('step-b')];
  assert.match(edgesProblem([{ id: 'e-1', from: 'step-a', to: 'step-a' }], steps) ?? '', /itself/i);
  assert.match(edgesProblem([{ id: 'e-1', from: 'step-a', to: TRIGGER_ID }], steps) ?? '', /before the trigger/i);
  assert.match(
    edgesProblem([{ id: 'e-1', from: 'step-a', to: 'step-b', branchLabel: 'maybe' as never }], steps) ?? '',
    /true or false/i
  );
  assert.match(
    edgesProblem(
      [
        { id: 'e-1', from: 'step-a', to: 'step-b' },
        { id: 'e-2', from: 'step-a', to: 'step-b' }
      ],
      steps
    ) ?? '',
    /same pair/i
  );
});

test('lists are lists and objects are objects', () => {
  assert.match(stepsProblem('steps') ?? '', /list/i);
  assert.match(edgesProblem({}, []) ?? '', /list/i);
  assert.match(stepsProblem([null]) ?? '', /object/i);
  assert.match(triggerProblem(null) ?? '', /object/i);
});

test('a step may ask for retries, within reason', () => {
  const base = { id: 'call', name: 'Call', kind: 'http' as const, position: { x: 0, y: 0 } };
  assert.equal(stepsProblem([{ ...base, config: { retries: 3 } }]), null);
  assert.equal(stepsProblem([{ ...base, config: {} }]), null, 'absent means none');
  for (const bad of [-1, 6, 1.5, '2']) {
    assert.match(String(stepsProblem([{ ...base, config: { retries: bad } }])), /retries/);
  }
});

test('a git step may ask for a write operation, and the shape checker lets it through', () => {
  // The shape checker's job is "is this storable", not "is this allowed to run". Whether a write
  // actually happens is the runner's gate on `allowPush`, which is tested separately — a graph that
  // commits is perfectly storable in a workflow nobody has armed, it just fails when it runs.
  assert.equal(
    stepsProblem([step('step-a', { kind: 'git', config: { operation: 'push' } })]),
    null
  );
  assert.equal(
    stepsProblem([step('step-a', { kind: 'git', config: { operation: 'commit', message: 'Fix the thing' } })]),
    null
  );
});

test('a git operation this server does not have is refused rather than falling back to status', () => {
  const problem = stepsProblem([step('step-a', { kind: 'git', name: 'Nuke', config: { operation: 'reset-hard' as unknown as undefined } })]);
  assert.match(String(problem), /git operation this server does not have/);
});

test('an over-long commit message or branch name is refused', () => {
  assert.match(
    String(stepsProblem([step('step-c', { kind: 'git', name: 'C', config: { operation: 'commit', message: 'x'.repeat(WORKFLOW_LIMITS.message + 1) } })])),
    /message over/
  );
  assert.match(
    String(stepsProblem([step('step-b', { kind: 'git', name: 'B', config: { operation: 'branch', branch: 'b'.repeat(WORKFLOW_LIMITS.branch + 1) } })])),
    /branch name over/
  );
});
