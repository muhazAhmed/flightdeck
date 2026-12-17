import type { FastifyInstance } from 'fastify';
import { summarise, type Workflow, type WorkflowSummary } from '@shared/workflows';
import * as workflows from '../workflows.js';
import { badRequest, notFound } from '../errors.js';

/** Long enough for a sentence, short enough that a name still fits on a card. */
const NAME_MAX = 80;
const DESCRIPTION_MAX = 300;

export async function workflowRoutes(app: FastifyInstance): Promise<void> {
  // Summaries, not whole graphs: the list draws rows, and a page of full graphs would grow with
  // every node the user ever added.
  app.get('/api/workflows', async (): Promise<WorkflowSummary[]> => workflows.list().map(summarise));

  app.get<{ Params: { id: string } }>('/api/workflows/:id', async (req, reply) => {
    const workflow = workflows.read(req.params.id);
    return workflow ?? notFound(reply, 'No such workflow.');
  });

  app.post<{ Body: { name?: string; description?: string } }>('/api/workflows', async (req, reply) => {
    const name = req.body?.name?.trim();
    if (!name) return badRequest(reply, 'A workflow needs a name.');
    if (name.length > NAME_MAX) return badRequest(reply, `A name can be at most ${NAME_MAX} characters.`);
    const description = req.body?.description?.trim() ?? '';
    if (description.length > DESCRIPTION_MAX) {
      return badRequest(reply, `A description can be at most ${DESCRIPTION_MAX} characters.`);
    }
    return workflows.create(name, description);
  });

  app.patch<{ Params: { id: string }; Body: Partial<Workflow> }>('/api/workflows/:id', async (req, reply) => {
    const { name, description, trigger, steps, edges } = req.body ?? {};
    if (name !== undefined && (!name.trim() || name.length > NAME_MAX)) {
      return badRequest(reply, `A name must be 1 to ${NAME_MAX} characters.`);
    }
    if (description !== undefined && description.length > DESCRIPTION_MAX) {
      return badRequest(reply, `A description can be at most ${DESCRIPTION_MAX} characters.`);
    }
    if (steps !== undefined && !Array.isArray(steps)) return badRequest(reply, 'steps must be a list.');
    if (edges !== undefined && !Array.isArray(edges)) return badRequest(reply, 'edges must be a list.');

    const patch: Partial<Workflow> = {};
    if (name !== undefined) patch.name = name.trim();
    if (description !== undefined) patch.description = description.trim();
    if (trigger !== undefined) patch.trigger = trigger;
    if (steps !== undefined) patch.steps = steps;
    if (edges !== undefined) patch.edges = edges;

    const updated = workflows.update(req.params.id, patch);
    return updated ?? notFound(reply, 'No such workflow.');
  });

  app.delete<{ Params: { id: string } }>('/api/workflows/:id', async (req, reply) =>
    workflows.remove(req.params.id) ? { ok: true } : notFound(reply, 'No such workflow.')
  );
}
