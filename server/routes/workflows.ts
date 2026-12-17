import type { FastifyInstance } from 'fastify';
import { WORKFLOW_LIMITS, summarise, type Workflow, type WorkflowSummary } from '@shared/workflows';
import * as workflows from '../workflows.js';
import { graphProblem } from '../workflowShape.js';
import { badRequest, notFound } from '../errors.js';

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
    if (name.length > WORKFLOW_LIMITS.name) {
      return badRequest(reply, `A name can be at most ${WORKFLOW_LIMITS.name} characters.`);
    }
    const description = req.body?.description?.trim() ?? '';
    if (description.length > WORKFLOW_LIMITS.description) {
      return badRequest(reply, `A description can be at most ${WORKFLOW_LIMITS.description} characters.`);
    }
    return workflows.create(name, description);
  });

  /**
   * The canvas's save, and also how a workflow is renamed.
   *
   * The whole graph arrives each time rather than a diff — it is a few kilobytes, and a patch
   * protocol would be more to get wrong than the bytes are worth on localhost. Every field is
   * checked before anything is written (see server/workflowShape.ts): the editor is the only
   * caller today, and a bug in it must not be able to leave a file the editor cannot reopen.
   */
  app.patch<{ Params: { id: string }; Body: Partial<Workflow> }>('/api/workflows/:id', async (req, reply) => {
    const stored = workflows.read(req.params.id);
    if (!stored) return notFound(reply, 'No such workflow.');

    const { name, description, trigger, steps, edges, groups, allowPush } = req.body ?? {};
    if (name !== undefined && (!name.trim() || name.length > WORKFLOW_LIMITS.name)) {
      return badRequest(reply, `A name must be 1 to ${WORKFLOW_LIMITS.name} characters.`);
    }
    if (description !== undefined && description.length > WORKFLOW_LIMITS.description) {
      return badRequest(reply, `A description can be at most ${WORKFLOW_LIMITS.description} characters.`);
    }

    const problem = graphProblem({ trigger, steps, edges, groups }, stored.steps, stored.groups ?? []);
    if (problem) return badRequest(reply, problem, 'BAD_GRAPH');

    const patch: Partial<Workflow> = {};
    if (name !== undefined) patch.name = name.trim();
    if (description !== undefined) patch.description = description.trim();
    if (trigger !== undefined) patch.trigger = trigger;
    if (steps !== undefined) patch.steps = steps;
    if (edges !== undefined) patch.edges = edges;
    if (groups !== undefined) patch.groups = groups;
    // Booleaned rather than passed through: this one decides whether a run may write to a
    // repository, and "truthy" is not a good enough reason to let it.
    if (allowPush !== undefined) {
      if (typeof allowPush !== 'boolean') return badRequest(reply, 'allowPush is true or false.');
      patch.allowPush = allowPush;
    }

    const updated = workflows.update(req.params.id, patch);
    return updated ?? notFound(reply, 'No such workflow.');
  });

  app.delete<{ Params: { id: string } }>('/api/workflows/:id', async (req, reply) =>
    workflows.remove(req.params.id) ? { ok: true } : notFound(reply, 'No such workflow.')
  );
}
