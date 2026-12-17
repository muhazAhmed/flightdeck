import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS } from '../shared/types.ts';
import { buildArgs } from '../server/agent.ts';

/**
 * Every setting must actually do something.
 *
 * A preference that saves and changes nothing is worse than a disabled one: it looks like a feature
 * and behaves like a lie. These tests pin the wiring for each field added with the settings sections.
 */

const chat = {
  id: 'c1',
  projectId: 'p1',
  parentChatId: null,
  title: 'Test',
  sessionId: '11111111-2222-3333-4444-555555555555',
  permissionMode: 'acceptEdits' as const,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastMessageAt: null
};

test('a turn cap reaches the CLI as --max-turns', () => {
  const args = buildArgs(chat, false, 30);
  const index = args.indexOf('--max-turns');
  assert.ok(index >= 0, 'flag missing');
  assert.equal(args[index + 1], '30');
});

test('no cap means the flag is absent entirely', () => {
  // `--max-turns 0` would end every run before it produced anything, so 0 must omit the flag rather
  // than pass a zero through.
  assert.ok(!buildArgs(chat, false, 0).includes('--max-turns'));
  assert.ok(!buildArgs(chat, false).includes('--max-turns'));
});

test('the turn cap does not disturb the flags the stream depends on', () => {
  const args = buildArgs(chat, false, 15);
  // --verbose is not optional: stream-json refuses to emit without it.
  for (const flag of ['-p', '--output-format', '--input-format', '--include-partial-messages', '--verbose']) {
    assert.ok(args.includes(flag), `${flag} missing`);
  }
  assert.ok(args.includes('--session-id'));
});

test('defaults are inert: a fresh install changes no CLI behaviour', () => {
  // Every added default must be the "do nothing" value, so installing an update cannot silently
  // change how runs behave.
  assert.equal(DEFAULT_SETTINGS.maxTurns, 0);
  assert.equal(DEFAULT_SETTINGS.defaultModel, '');
  assert.equal(DEFAULT_SETTINGS.terminalShell, '');
  assert.equal(DEFAULT_SETTINGS.defaultPermissionMode, 'acceptEdits');
});

test('every new setting is validated server-side', () => {
  const source = readFileSync('server/routes/settings.ts', 'utf8');
  for (const field of [
    'terminalFontSize',
    'terminalCursorBlink',
    'defaultModel',
    'defaultPermissionMode',
    'maxTurns'
  ]) {
    assert.ok(source.includes(`patch.${field} !== undefined`), `${field} is not validated`);
  }
  // A free-text model id reaches the CLI as `--model claude-opus-6` and fails per run with an error
  // that reads like a Flight Deck bug.
  assert.match(source, /MODEL_OPTIONS\.some/);
});

test('the model default collapses to undefined, never an empty string', () => {
  const source = readFileSync('server/routes/chats.ts', 'utf8');
  // `--model ""` is an error; the field has to be absent for the CLI to use its own default.
  assert.match(source, /model: model\?\.trim\(\) \|\| s\.settings\?\.defaultModel \|\| undefined/);
});

test('a new project inherits the configured permission mode', () => {
  const source = readFileSync('server/routes/projects.ts', 'utf8');
  assert.match(source, /s\.settings\?\.defaultPermissionMode \?\? 'acceptEdits'/);
});

test('terminal appearance changes mutate the live instance instead of recreating it', () => {
  const source = readFileSync('client/features/terminal/useTerminal.ts', 'utf8');
  // Recreating the terminal tears down xterm and its socket and discards what is on screen, so nudging the
  // font size would blank a running build's output.
  assert.match(source, /terminal\.options\.fontSize = appearance\.fontSize/);
  const creation = source.slice(source.indexOf('const initial = appearanceRef.current'));
  const depsAt = creation.indexOf('}, [shellId');
  // Without this the slice below is empty and the assertion passes for the wrong reason.
  assert.ok(depsAt >= 0, 'could not find the creation effect dependency list');
  const deps = creation.slice(depsAt, depsAt + 60);
  assert.ok(!deps.includes('appearance'), `appearance must not be a dependency of the creation effect: ${deps}`);
});
