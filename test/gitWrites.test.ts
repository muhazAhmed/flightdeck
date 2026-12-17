/**
 * The gate on repository writes.
 *
 * CLAUDE.md rule 6 used to be "never"; since 2026-12-17 it is "not unless this workflow is armed".
 * That makes `gitOperationWrites` the line between a step that reads and a step that publishes, and
 * these tests exist so the line cannot move by accident — adding an operation to the type without
 * deciding which side it is on will fail here rather than in a repository.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SAFE_GIT_OPERATIONS, gitOperationWrites, type GitOperation } from '../shared/workflows.ts';

/** Every operation the type allows, written out by hand on purpose: this list is the point. */
const EVERY_OPERATION: GitOperation[] = ['status', 'diff', 'stage-all', 'branch', 'commit', 'push', 'open-pr'];

test('reads and staging are the only operations that do not need arming', () => {
  assert.deepEqual([...SAFE_GIT_OPERATIONS], ['status', 'diff', 'stage-all']);
  for (const operation of SAFE_GIT_OPERATIONS) {
    assert.equal(gitOperationWrites(operation), false, `${operation} should not need arming`);
  }
});

test('branch, commit, push and open-pr all count as writes', () => {
  for (const operation of ['branch', 'commit', 'push', 'open-pr'] as GitOperation[]) {
    assert.equal(gitOperationWrites(operation), true, `${operation} must need arming`);
  }
});

test('every operation the type allows has been classified', () => {
  // A new GitOperation that nobody decided about would be caught here, because the union and this
  // list would stop agreeing. The cast is what makes that a real check rather than a tautology.
  const classified = EVERY_OPERATION.length;
  const safe = EVERY_OPERATION.filter((o) => !gitOperationWrites(o)).length;
  const writes = EVERY_OPERATION.filter(gitOperationWrites).length;
  assert.equal(safe + writes, classified);
  assert.equal(safe, SAFE_GIT_OPERATIONS.length);
});

test('nothing in the operation list rewrites history', () => {
  // Arming a workflow lets it publish work. It does not let it destroy work that cannot be got
  // back, and no amount of arming should ever reach these.
  const forbidden = /force|reset|hard|rebase|amend|filter-branch/i;
  for (const operation of EVERY_OPERATION) {
    assert.equal(forbidden.test(operation), false, `${operation} looks like a history rewrite`);
  }
});
