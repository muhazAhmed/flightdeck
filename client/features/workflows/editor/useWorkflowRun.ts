import { useCallback, useEffect, useRef, useState } from 'react';
import type { Run, RunEvent, RunStep } from '@shared/runs';
import { runsApi } from '../runsApi';

export interface RunState {
  run: Run | null;
  /** Set when the run could not be started, or the stream broke. Never a summary of either. */
  error: { message: string; detail?: string } | null;
  starting: boolean;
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
  const [state, setState] = useState<RunState>({ run: null, error: null, starting: false });

  const queue = useRef<RunEvent[]>([]);
  const frame = useRef<number | null>(null);
  const controller = useRef<AbortController | null>(null);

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

  /** Attach to whatever this workflow was already doing, so reopening the editor is not amnesia. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { runs, runningId } = await runsApi.list(workflowId);
        if (cancelled) return;
        if (runningId) {
          void follow(runningId);
          return;
        }
        const last = runs[0];
        if (!last) return;
        const run = await runsApi.read(workflowId, last.id);
        if (!cancelled) setState((previous) => ({ ...previous, run }));
      } catch {
        // No history is not a failure worth putting on screen; starting a run will say so if the
        // server is really unreachable.
      }
    })();
    return () => {
      cancelled = true;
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
    setState({ run: null, error: null, starting: true });
    try {
      const run = await runsApi.start(workflowId);
      setState({ run, error: null, starting: false });
      void follow(run.id);
    } catch (err) {
      const problem = err as { message?: string; detail?: string };
      setState({
        run: null,
        starting: false,
        error: { message: problem.message ?? 'Could not start this run.', detail: problem.detail }
      });
    }
  }, [workflowId, follow]);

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
  return { ...state, running, start, stop };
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
