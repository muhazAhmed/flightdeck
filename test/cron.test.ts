import test from 'node:test';
import assert from 'node:assert/strict';
import { cronMatches, nextCronTimes, parseCron, type CronFields } from '../shared/cron.ts';
import { triggerProblem } from '../server/workflowShape.ts';

function fields(expression: string): CronFields {
  const parsed = parseCron(expression);
  assert.ok('fields' in parsed, `"${expression}" should parse: ${JSON.stringify(parsed)}`);
  return parsed.fields;
}

/** Local time, like the ticker: these are the minutes a person means. */
function at(text: string): Date {
  return new Date(text);
}

test('the five fields parse the forms people actually write', () => {
  assert.deepEqual([...fields('0 9 * * 1-5').hour], [9]);
  assert.deepEqual([...fields('*/15 * * * *').minute], [0, 15, 30, 45]);
  assert.deepEqual([...fields('0 9,17 * * *').hour], [9, 17]);
  assert.deepEqual([...fields('0 0 1 jan *').month], [1]);
  assert.deepEqual([...fields('0 9 * * mon-fri').dayOfWeek], [1, 2, 3, 4, 5]);
  assert.deepEqual([...fields('0 8-18/4 * * *').hour], [8, 12, 16]);
  assert.deepEqual([...fields('0 9 * * 7').dayOfWeek], [0], 'seven is Sunday, as it is everywhere else');
});

test('an expression this cannot honour is refused rather than half-kept', () => {
  for (const bad of ['', '0 9 * *', '0 9 * * * *', '60 9 * * *', '0 24 * * *', '0 9 32 * *', '@daily', '0 9 * * xyz', '5-1 * * * *', '*/0 * * * *']) {
    const parsed = parseCron(bad);
    assert.ok('problem' in parsed, `"${bad}" should not parse`);
  }
});

test('a minute matches only when every field does', () => {
  const weekdayNine = fields('0 9 * * 1-5');
  assert.equal(cronMatches(weekdayNine, at('2026-12-17T09:00:00')), true, 'a Thursday at nine');
  assert.equal(cronMatches(weekdayNine, at('2026-12-17T09:01:00')), false);
  assert.equal(cronMatches(weekdayNine, at('2026-12-17T10:00:00')), false);
  assert.equal(cronMatches(weekdayNine, at('2026-12-19T09:00:00')), false, 'a Saturday');
});

test('two restricted day fields mean either, the way every other cron reads it', () => {
  const firstOrMonday = fields('0 9 1 * mon');
  assert.equal(cronMatches(firstOrMonday, at('2027-01-01T09:00:00')), true, 'the first, a Friday');
  assert.equal(cronMatches(firstOrMonday, at('2027-01-04T09:00:00')), true, 'a Monday, not the first');
  assert.equal(cronMatches(firstOrMonday, at('2027-01-05T09:00:00')), false);

  const everyMonday = fields('0 9 * * mon');
  assert.equal(cronMatches(everyMonday, at('2027-01-01T09:00:00')), false, 'with one field open it is an and');
});

test('the next times are the next times, and they are what fires', () => {
  const weekdayNine = fields('0 9 * * 1-5');
  const next = nextCronTimes(weekdayNine, at('2026-12-17T09:30:00'), 3);
  assert.deepEqual(
    next.map((t) => t.toISOString().slice(0, 16)),
    ['2026-12-18T09:00', '2026-12-21T09:00', '2026-12-22T09:00'].map((t) =>
      at(`${t}:00`).toISOString().slice(0, 16)
    ),
    'Friday, then over the weekend to Monday and Tuesday'
  );
  for (const time of next) assert.equal(cronMatches(weekdayNine, time), true);
});

test('a rare expression still answers within a year, or not at all', () => {
  const newYear = fields('0 3 1 1 *');
  const next = nextCronTimes(newYear, at('2026-12-17T09:30:00'), 2);
  assert.equal(next.length, 1, 'only one new year fits inside a year');
  assert.equal(cronMatches(newYear, next[0] as Date), true);

  // The 30th of February never comes, and the editor should simply show nothing.
  assert.deepEqual(nextCronTimes(fields('0 0 30 2 *'), at('2026-12-17T09:30:00'), 3), []);
});

test('the server refuses a schedule whose expression it could never act on', () => {
  const position = { x: 0, y: 0 };
  assert.equal(triggerProblem({ kind: 'schedule', config: { cron: '0 9 * * 1-5' }, position }), null);
  assert.equal(
    triggerProblem({ kind: 'schedule', config: {}, position }),
    null,
    'a workflow still being written saves with no expression at all'
  );
  assert.match(String(triggerProblem({ kind: 'schedule', config: { cron: '0 9 * *' }, position })), /five fields/);
});
