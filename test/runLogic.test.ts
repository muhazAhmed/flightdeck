import test from 'node:test';
import assert from 'node:assert/strict';
import { TRIGGER_ID, type WorkflowEdge } from '../shared/workflows.ts';
import {
  compare,
  evaluateBranch,
  fillTemplate,
  nextStepIds,
  normaliseKey,
  putOutput,
  resolvePath,
  startStepIds,
  type RunContext
} from '../server/runLogic.ts';

function contextWith(entries: [string, string][]): RunContext {
  const context: RunContext = { steps: {} };
  for (const [name, output] of entries) putOutput(context, name, output, 'succeeded');
  return context;
}

test('a step name is matched however it was typed', () => {
  assert.equal(normaliseKey('Review diff'), normaliseKey('review-diff'));
  assert.equal(normaliseKey('  REVIEW_DIFF '), 'reviewdiff');
  const context = contextWith([['Review diff', 'all clear']]);
  assert.equal(resolvePath('steps.review diff.output', context), 'all clear');
  assert.equal(resolvePath('steps.ReviewDiff.output', context), 'all clear');
  assert.equal(resolvePath('steps.review-diff', context), 'all clear', 'output is the default field');
  assert.equal(resolvePath('steps.review diff.status', context), 'succeeded');
});

test('an unknown template resolves to nothing rather than to its own braces', () => {
  const context = contextWith([['one', 'first']]);
  assert.equal(fillTemplate('{{ steps.two.output }}', context), '');
  assert.equal(fillTemplate('{{ nonsense }}', context), '');
  assert.equal(fillTemplate('{{ steps.one.colour }}', context), '');
  assert.equal(fillTemplate('plain text', context), 'plain text');
  assert.equal(fillTemplate(undefined, context), '');
});

test('templates fill in place, more than one per string', () => {
  const context = contextWith([
    ['ticket', '42'],
    ['state', 'open']
  ]);
  assert.equal(
    fillTemplate('https://example.com/api/tickets/{{ steps.ticket.output }}?state={{ steps.state.output }}', context),
    'https://example.com/api/tickets/42?state=open'
  );
});

test('every comparator compares text', () => {
  assert.deepEqual(compare('a', 'equals', 'a'), { value: true });
  assert.deepEqual(compare('a', 'not-equals', 'b'), { value: true });
  assert.deepEqual(compare('abc', 'contains', 'b'), { value: true });
  assert.deepEqual(compare('   ', 'is-empty', ''), { value: true });
  assert.deepEqual(compare('x', 'is-not-empty', ''), { value: true });
  assert.deepEqual(compare('FAIL: 2', 'matches', '^FAIL'), { value: true });
});

test('a broken regular expression fails the step instead of quietly being false', () => {
  const result = compare('anything', 'matches', '([');
  assert.ok('problem' in result);
});

test('a branch resolves both sides before it compares them', () => {
  const context = contextWith([['review', 'FAIL: two problems']]);
  const result = evaluateBranch({ left: '{{ steps.review.output }}', operator: 'contains', right: 'FAIL' }, context);
  assert.ok('taken' in result);
  assert.equal(result.taken, 'true');
  assert.equal(result.left, 'FAIL: two problems');
});

test('a unary branch ignores the right-hand side entirely', () => {
  const context = contextWith([['diff', '']]);
  const result = evaluateBranch({ left: '{{ steps.diff.output }}', operator: 'is-empty', right: 'ignored' }, context);
  assert.ok('taken' in result);
  assert.equal(result.taken, 'true');
  assert.equal(result.right, '');
});

test('a branch with no operator set compares for equality, and an empty left side is empty text', () => {
  const result = evaluateBranch({ left: '{{ steps.missing.output }}', right: '' }, { steps: {} });
  assert.ok('taken' in result);
  assert.equal(result.taken, 'true');
});

const edges: WorkflowEdge[] = [
  { id: 'e1', from: TRIGGER_ID, to: 'a' },
  { id: 'e2', from: 'a', to: 'b' },
  { id: 'e3', from: 'b', to: 'c', branchLabel: 'true' },
  { id: 'e4', from: 'b', to: 'd', branchLabel: 'false' },
  { id: 'e5', from: 'a', to: 'e' }
];

test('a run starts at whatever the trigger is wired to', () => {
  assert.deepEqual(startStepIds(edges), ['a']);
  assert.deepEqual(startStepIds([]), []);
});

test('a branch takes only the side it chose, and everything else takes all of its edges', () => {
  assert.deepEqual(nextStepIds(edges, 'b', 'true'), ['c']);
  assert.deepEqual(nextStepIds(edges, 'b', 'false'), ['d']);
  assert.deepEqual(nextStepIds(edges, 'a'), ['b', 'e'], 'fan-out keeps the order the edges were drawn in');
  assert.deepEqual(nextStepIds(edges, 'c'), []);
});

function withDelivery(json: unknown, body?: string): RunContext {
  return {
    steps: {},
    trigger: {
      body: body ?? JSON.stringify(json),
      json,
      headers: { 'content-type': 'application/json', 'x-event': 'ticket.opened' },
      query: { source: 'portal' }
    }
  };
}

test('a webhook body is readable whole and field by field', () => {
  const context = withDelivery({ ticket: { id: 42, title: 'Login is broken' }, tags: ['bug', 'urgent'] });
  assert.equal(fillTemplate('{{ trigger.body }}', context), context.trigger?.body);
  assert.equal(fillTemplate('{{ trigger }}', context), context.trigger?.body);
  assert.equal(fillTemplate('{{ trigger.ticket.title }}', context), 'Login is broken');
  assert.equal(
    fillTemplate('{{ trigger.body.ticket.title }}', context),
    'Login is broken',
    'the long form reads the same field as the short one'
  );
  assert.equal(fillTemplate('{{ trigger.ticket.id }}', context), '42', 'a number arrives as text');
  assert.equal(fillTemplate('{{ trigger.tags.0 }}', context), 'bug');
  assert.equal(fillTemplate('{{ trigger.ticket }}', context), '{"id":42,"title":"Login is broken"}');
});

test('a webhook carries its headers and query, and nothing it did not send', () => {
  const context = withDelivery({ ok: true });
  assert.equal(fillTemplate('{{ trigger.headers.x-event }}', context), 'ticket.opened');
  assert.equal(fillTemplate('{{ trigger.headers.X-Event }}', context), 'ticket.opened', 'header names ignore case');
  assert.equal(fillTemplate('{{ trigger.query.source }}', context), 'portal');
  assert.equal(fillTemplate('{{ trigger.headers.x-nothing }}', context), '');
  assert.equal(fillTemplate('{{ trigger.ticket.title }}', context), '');
});

test('a manual run leaves every trigger template empty rather than failing', () => {
  const context: RunContext = { steps: {} };
  assert.equal(fillTemplate('Ticket {{ trigger.ticket.id }}', context), 'Ticket ');
  assert.equal(fillTemplate('{{ trigger.body }}', context), '');
});

test('a body that is not JSON is still available whole', () => {
  const context = withDelivery(undefined, 'deploy finished');
  assert.equal(fillTemplate('{{ trigger.body }}', context), 'deploy finished');
  assert.equal(fillTemplate('{{ trigger.anything }}', context), '');
});

test('a step that answers in JSON can hand several values to the steps after it', () => {
  // `output` alone means one step can pass exactly one thing on. A triage step has to pass the
  // project, the branch and the title, and this is how.
  const context: RunContext = { steps: {} };
  putOutput(context, 'Triage', '{"project":"app","branch":"task/CR-12","title":"Fix the redirect"}', 'succeeded');
  assert.equal(fillTemplate('{{ steps.Triage.json.project }}', context), 'app');
  assert.equal(fillTemplate('{{ steps.Triage.json.branch }}', context), 'task/CR-12');
  assert.equal(fillTemplate('{{ steps.triage.json.title }}', context), 'Fix the redirect');
});

test('JSON is found even when the model wrapped it in a sentence or a fence', () => {
  // A model told to answer in JSON will sometimes explain itself first however firmly it was asked
  // not to. Taking the outermost braces is what makes this work on a real answer.
  const context: RunContext = { steps: {} };
  putOutput(context, 'Triage', 'Sure — here is the task:\n```json\n{"project":"app"}\n```\nThat is the one.', 'succeeded');
  assert.equal(fillTemplate('{{ steps.Triage.json.project }}', context), 'app');
});

test('a nested value and a list item both resolve', () => {
  const context: RunContext = { steps: {} };
  putOutput(context, 'Triage', '{"task":{"key":"CR-12","labels":["bug","urgent"]}}', 'succeeded');
  assert.equal(fillTemplate('{{ steps.Triage.json.task.key }}', context), 'CR-12');
  assert.equal(fillTemplate('{{ steps.Triage.json.task.labels.0 }}', context), 'bug');
});

test('output that is not JSON resolves empty rather than failing the run', () => {
  // The same rule as every other unknown path: a half-written workflow is the normal state of one
  // being built, and the run log is where a wrong name becomes obvious.
  const context: RunContext = { steps: {} };
  putOutput(context, 'Triage', 'I could not find a task for you.', 'succeeded');
  assert.equal(fillTemplate('{{ steps.Triage.json.project }}', context), '');
  assert.equal(fillTemplate('{{ steps.Triage.output }}', context), 'I could not find a task for you.');
});
