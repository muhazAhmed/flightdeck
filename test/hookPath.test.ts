import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseHookPath } from '../shared/workflows.ts';
import { triggerProblem } from '../server/workflowShape.ts';

const position = { x: 0, y: 0 };

test('a webhook path is stored as the bare slug, however it was typed', () => {
  assert.equal(normaliseHookPath('ticket-opened'), 'ticket-opened');
  assert.equal(normaliseHookPath('  /hooks/ticket-opened/ '), 'ticket-opened', 'the prefix people paste back is trimmed');
  assert.equal(normaliseHookPath('http://127.0.0.1:5174/hooks/ticket-opened'), 'ticket-opened');
  assert.equal(normaliseHookPath('Ticket-Opened'), 'ticket-opened', 'paths are matched without case');
  assert.equal(normaliseHookPath('team/ticket_opened'), 'team/ticket_opened');
});

test('a webhook path that could not be a safe route is refused', () => {
  for (const bad of ['', '   ', '/', 'hooks/', '../secrets', 'a//b', '-leading', 'has space', 'a'.repeat(81)]) {
    assert.equal(normaliseHookPath(bad), null, `"${bad}" should not become a path`);
  }
  assert.equal(normaliseHookPath(undefined), null);
});

test('the server refuses a trigger whose webhook path it could never serve', () => {
  const ok = triggerProblem({ kind: 'webhook', config: { path: 'ticket-opened' }, position });
  assert.equal(ok, null);

  const empty = triggerProblem({ kind: 'webhook', config: {}, position });
  assert.equal(empty, null, 'a workflow still being written saves with no path at all');

  const bad = triggerProblem({ kind: 'webhook', config: { path: '../escape' }, position });
  assert.match(String(bad), /webhook path/);

  const long = triggerProblem({ kind: 'webhook', config: { path: 'ok', secret: 'x'.repeat(201) }, position });
  assert.match(String(long), /secret/);
});
