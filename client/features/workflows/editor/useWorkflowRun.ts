import { useCallback, useEffect, useRef, useState } from 'react';
import type { Run, RunEvent, RunStep, RunSummary } from '@shared/runs';
import { runsApi } from '../runsApi';

/** How often an open editor asks whether a webhook started this workflow behind its back. */
const WATCH_MS = 3000;

export interface RunState {
  run: Run | null;
  /** Set when the run could not be started, or the stream broke. Never a summary of either. */
  error: { message: string; detail?: string } | null;
  starting: boolean;
  /** Every run this workflow has on disk, newest first. Refreshed on the same tick as the watcher. */
  history: RunSummary[];
}

/**
 * Owns the run being watched: starting it, following its stream, stopping it.
 *
 * THE PERFORMANCE CONTRACT (CLAUDE.md rule 3): an agent step emits text continuously, and the
 * server already pools it over 60ms. Here is the second half — events land in a ref and are folded
 * into state on a `requestAnimationFrame`, so a chatty step costs one render a frame instead of
 * one per chunk.
 *
 * The stream is a subscription. Leaving the editor drops the reader; the run carries on, and
 * reopening the workflow attaches to it again, because walking away from a run is the point of
 * having one.
 */
export function useWorkflowRun(workflowId: string) {
  const [state, setState] = useState<RunState>({ run: null, error: null, starting: false, history: [] });

  const queue = useRef<RunEvent[]>([]);
  const frame = useRef<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  /** The run this editor is already following, so the watcher below never attaches to it twice. */
  const following = useRef<string | null>(null);
  /** What is on screen, so the watcher can tell a new run from the one already being shown. */
  const shown = useRef<string | null>(null);
  shown.current = state.run?.id ?? null;
  /** Set while the user is reading a run they chose from the history, rather than the newest one. */
  const picked = useRef(false);

  const applyQueued = useCallback(() => {
    frame.current = null;
    const events = queue.current;
    if (events.length === 0) return;
    queue.current = [];
    setState((previous) => ({ ...previous, run: reduce(previous.run, events) }));
  }, []);

  const enqueue = useCallback(
    (event: RunEvent) => {
      queue.current.push(event);
      if (frame.current === null) frame.current = requestAnimationFrame(applyQueued);
    },
    [applyQueued]
  );

  const follow = useCallback(
    async (runId: string) => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      following.current = runId;
      try {
        const response = await fetch(runsApi.streamUrl(workflowId, runId), { signal: abort.signal });
        if (!response.ok || !response.body) {
          setState((previous) => ({
            ...previous,
            error: { message: 'Could not follow this run.', detail: `${response.status} ${response.statusText}` }
          }));
          return;
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let carry = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          carry += decoder.decode(value, { stream: true });
          // SSE frames are separated by a blank line, and a chunk can split one in half.
          const frames = carry.split('\n\n');
          carry = frames.pop() ?? '';
          for (const chunk of frames) {
            const line = chunk.split('\n').find((l) => l.startsWith('data: '));
            if (!line) continue;
            try {
              enqueue(JSON.parse(line.slice(6)) as RunEvent);
            } catch {
              /* a truncated frame is not worth killing the stream over */
            }
          }
        }
      } catch (err) {
        if (abort.signal.aborted) return;
        setState((previous) => ({
          ...previous,
          error: {
            message: 'The run stream was interrupted.',
            detail: err instanceof Error ? err.message : String(err)
          }
        }));
      } finally {
        if (controller.current === abort) controller.current = null;
      }
    },
    [workflowId, enqueue]
  );

  /**
   * Attach to whatever this workflow is doing — now, and every few seconds after.
   *
   * Reopening the editor mid-run is not amnesia, and neither is a webhook: a delivery starts a run
   * nothing on this page asked for, and an editor that only looked once would sit there showing the
   * canvas while the graph on it ran. One small list request on a timer is the whole mechanism; a
   * second stream to subscribe to runs that do not exist yet would be more machinery than this is
   * worth on one machine.
   */
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      try {
        const { runs, runningId } = await runsApi.list(workflowId);
        if (cancelled) return;
        setState((previous) => ({ ...previous, history: runs }));
        if (runningId && following.current !== runningId) {
          void follow(runningId);
        } else if (picked.current) {
          // The user is reading an old run. Nothing may yank it out from under them; a run that
          // starts while they read it is caught by the branch above, which is the one case where
          // the live thing matters more than the one they chose.
        } else if (!runningId && runs[0] && runs[0].id !== shown.current) {
          // A run that began and ended between two of these — a webhook over a graph of fast steps
          // — is never streamed to anyone. It is still the last thing this workflow did.
          const run = await runsApi.read(workflowId, runs[0].id);
          if (!cancelled) setState((previous) => ({ ...previous, run }));
        }
      } catch {
        // No history is not a failure worth putting on screen; starting a run will say so if the
        // server is really unreachable.
      }
      if (!cancelled) timer = setTimeout(() => void check(), WATCH_MS);
    };

    void check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [workflowId, follow]);

  useEffect(
    () => () => {
      controller.current?.abort();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    []
  );

  const start = useCallback(async () => {
    picked.current = false;
    setState((previous) => ({ ...previous, run: null, error: null, starting: true }));
    try {
      const run = await runsApi.start(workflowId);
      setState((previous) => ({ ...previous, run, error: null, starting: false }));
      void follow(run.id);
    } catch (err) {
      const problem = err as { message?: string; detail?: string };
      setState((previous) => ({
        ...previous,
        run: null,
        starting: false,
        error: { message: problem.message ?? 'Could not start this run.', detail: problem.detail }
      }));
    }
  }, [workflowId, follow]);

  /** Show a run from the history. Detaches from any stream, because that run is over. */
  const show = useCallback(
    async (runId: string) => {
      controller.current?.abort();
      following.current = null;
      picked.current = true;
      try {
        const run = await runsApi.read(workflowId, runId);
        setState((previous) => ({ ...previous, run, error: null, starting: false }));
      } catch (err) {
        const problem = err as { message?: string; detail?: string };
        setState((previous) => ({
          ...previous,
          error: { message: problem.message ?? 'Could not open that run.', detail: problem.detail }
        }));
      }
    },
    [workflowId]
  );

  const stop = useCallback(async () => {
    const runId = state.run?.id;
    if (!runId) return;
    try {
      await runsApi.stop(workflowId, runId);
    } catch {
      // The run had already finished between the click and the request; the stream says so.
    }
  }, [workflowId, state.run?.id]);

  const running = state.run?.status === 'running';
  return { ...state, running, start, stop, show };
}

/** Fold stream events into the run. Pure, so an attach-late snapshot and a live tail agree. */
function reduce(previous: Run | null, events: RunEvent[]): Run | null {
  let run = previous;
  for (const event of events) {
    switch (event.type) {
      case 'snapshot':
      case 'run-end':
        run = event.run;
        break;
      case 'step-start':
        if (run) run = { ...run, steps: [...run.steps, event.step] };
        break;
      case 'step-end':
        if (run) run = { ...run, steps: run.steps.map((s) => (s.stepId === event.step.stepId && s.status === 'running' ? event.step : s)) };
        break;
      case 'step-output':
        if (run) {
          run = {
            ...run,
            steps: run.steps.map((step) =>
              step.stepId === event.stepId && step.status === 'running'
                ? ({ ...step, output: step.output + event.chunk } satisfies RunStep)
                : step
            )
          };
        }
        break;
    }
  }
  return run;
}
