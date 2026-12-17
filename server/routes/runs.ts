/**
 * Starting, watching and stopping runs.
 *
 * The stream is a subscription, not the run itself: a closed tab detaches a listener and the run
 * carries on, because a workflow is something you start and walk away from. Stopping is explicit.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { RunEvent } from '@shared/runs.js';
import * as workflows from '../workflows.js';
import * as runner from '../workflowRun.js';
import { badRequest, conflict, notFound } from '../errors.js';

/** Server-sent events, framed by hand for the same reason as the chat stream: three lines, and the
 *  flush behaviour stays where someone can see it. */
function openStream(reply: FastifyReply): (event: RunEvent) => void {
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  return (event: RunEvent) => {
    reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
  };
}

export async function runRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/workflows/:id/runs', async (req, reply) => {
    if (!workflows.read(req.params.id)) return notFound(reply, 'No such workflow.');
    return { runs: runner.listRuns(req.params.id), runningId: runner.runningRunId(req.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/workflows/:id/runs', async (req, reply) => {
    const workflow = workflows.read(req.params.id);
    if (!workflow) return notFound(reply, 'No such workflow.');
    const started = runner.startRun(workflow);
    // Already running is a conflict, not a bad request: the same answer a webhook delivery gets,
    // because it is the same refusal.
    if ('problem' in started) {
      return started.code === 'BUSY'
        ? conflict(reply, started.problem, started.code)
        : badRequest(reply, started.problem, started.code);
    }
    return started.run;
  });

  app.get<{ Params: { id: string; runId: string } }>('/api/workflows/:id/runs/:runId', async (req, reply) => {
    const run = runner.getRun(req.params.id, req.params.runId);
    return run ?? notFound(reply, 'No such run.');
  });

  app.post<{ Params: { id: string; runId: string } }>(
    '/api/workflows/:id/runs/:runId/stop',
    async (req, reply) => {
      const stopped = await runner.stopRun(req.params.runId);
      return stopped ? { ok: true } : notFound(reply, 'That run is not going.');
    }
  );

  /**
   * Watch a run.
   *
   * A finished run is answered with its final state and nothing else: the client has one path for
   * "show me this run" whether it is live or over, and no reason to poll for a stream that will
   * never speak.
   */
  app.get<{ Params: { id: string; runId: string } }>(
    '/api/workflows/:id/runs/:runId/stream',
    async (req, reply) => {
      const run = runner.getRun(req.params.id, req.params.runId);
      if (!run) return notFound(reply, 'No such run.');

      const send = openStream(reply);
      const unsubscribe = runner.subscribe(req.params.runId, (event) => {
        send(event);
        if (event.type === 'run-end') reply.raw.end();
      });

      if (!unsubscribe) {
        send({ type: 'snapshot', run });
        send({ type: 'run-end', run });
        reply.raw.end();
        return reply;
      }

      reply.raw.on('close', unsubscribe);
      return reply;
    }
  );
}
