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
