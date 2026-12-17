/**
 * The clock: one timer, in this process, that starts a run when a schedule trigger's minute comes
 * round.
 *
 * WHAT THIS IS NOT. CLAUDE.md forbids an orchestrator, a message bus, worktrees, per-agent branches
 * and remote runs, and it is still every bit of that. This is a `setTimeout` that calls the same
 * `startRun` the Run button calls, in the same process, on the same machine. It owns no queue, it
 * dispatches nothing to anyone, and a scheduled run is one pass over one graph exactly like every
 * other run. The owner asked for it; the rule it narrows is recorded in DECISIONS.md.
 *
 * NO CATCH-UP. A minute that passes while Flight Deck is closed — or while the machine is asleep —
 * is a minute that did not happen. Waking up to four hours of backlogged runs editing a repository
 * is precisely the behaviour nobody wants from a tool on their own laptop, and "it runs when I am
 * running" is a sentence a person can hold in their head.
 */
import { parseCron, cronMatches } from '@shared/cron';
import type { ScheduleTriggerConfig } from '@shared/workflows';
import * as workflows from './workflows.js';
import * as runner from './workflowRun.js';

/** A little after the turn of the minute, so the clock has definitely reached it. */
const TICK_OFFSET_MS = 250;

let timer: NodeJS.Timeout | null = null;

/** The minute each workflow last fired on, so a tick that lands twice cannot run it twice. */
const fired = new Map<string, string>();

/** Local time, because `0 9 * * 1-5` means nine in the morning where the person is. */
function minuteKey(now: Date): string {
  return [now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()].join('-');
}

/**
 * Check every schedule against this minute and start what is due.
 *
 * Exported and taking its `now` as an argument so the decision can be tested at any time of any
 * day without waiting for one.
 */
export function tick(now: Date, log?: (message: string) => void): string[] {
  const key = minuteKey(now);
  const started: string[] = [];

  for (const workflow of workflows.list()) {
    if (workflow.trigger.kind !== 'schedule') continue;
    const parsed = parseCron((workflow.trigger.config as ScheduleTriggerConfig).cron);
    // A half-written expression is the normal state of a workflow being edited. The editor says so
    // under the field; saying it again here once a minute would be noise.
    if ('problem' in parsed) continue;
    if (!cronMatches(parsed.fields, now)) continue;
    if (fired.get(workflow.id) === key) continue;

    fired.set(workflow.id, key);
    const result = runner.startRun(workflow, { kind: 'schedule' });
    if ('problem' in result) {
      // Almost always BUSY: the last run of this schedule is still going. Skipping the minute is
      // the only honest answer, because queueing it would make this a scheduler.
      log?.(`schedule: "${workflow.name}" skipped — ${result.problem}`);
      continue;
    }
    log?.(`schedule: "${workflow.name}" started run ${result.run.id}`);
    started.push(workflow.id);
  }

  return started;
}

/** Start the clock. Idempotent, so a second call cannot give the minute two tickers. */
export function startSchedules(log?: (message: string) => void): void {
  if (timer) return;
  const arm = () => {
    const delay = 60_000 - (Date.now() % 60_000) + TICK_OFFSET_MS;
    timer = setTimeout(() => {
      try {
        tick(new Date(), log);
      } catch (err) {
        log?.(`schedule: tick failed — ${err instanceof Error ? err.message : String(err)}`);
      }
      // Re-armed from the clock each time rather than on a 60s interval, so a slow tick or a
      // sleeping machine cannot walk the fire time away from the top of the minute.
      arm();
    }, delay);
    // The listening socket keeps the process alive; this timer should not be what holds it open.
    timer.unref?.();
  };
  arm();
}

export function stopSchedules(): void {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  fired.clear();
}
