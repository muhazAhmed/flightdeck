/**
 * Webhooks: an outside POST starts a run.
 *
 * This is the only route on this server that exists to be called by something other than the Flight
 * Deck page, which is why it is the only one with a doorway this long. A delivery can start an
 * agent in one of the user's repositories, so before anything runs:
 *
 *   1. It must be a POST that no browser page sent. A delivery from a real sender (GitHub, a CI
 *      job, curl, a tunnel) carries no `Origin`; a drive-by form post from a page the user happens
 *      to have open does. Any request carrying one is refused — this server is on localhost, and
 *      localhost is reachable from every tab.
 *   2. The path must match exactly one workflow. Two workflows claiming the same path is a question
 *      only the user can answer, so it is refused by name rather than guessed at.
 *   3. If the workflow has a secret, the delivery must carry it.
 *
 * It is still only bound to 127.0.0.1 (server/index.ts). Reaching it from a service on the internet
 * means pointing a tunnel at this port, and that is the moment the secret stops being optional.
 */
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { normaliseHookPath, type WebhookTriggerConfig, type Workflow } from '@shared/workflows';
import * as workflows from '../workflows.js';
import * as runner from '../workflowRun.js';
import type { TriggerPayload } from '../runLogic.js';
import { conflict, forbidden, notFound, unauthorized } from '../errors.js';

/** A delivery is a message, not an upload. Generous for a payload, far under the global cap. */
const BODY_LIMIT = 1024 * 1024;

/** Never handed to a step: a template that echoed one into an API call would leak it. */
const SECRET_HEADERS = ['x-flight-deck-secret', 'authorization', 'cookie', 'proxy-authorization'];

/** The header a sender puts the secret in. `?secret=` works too, for senders with no header field. */
const SECRET_HEADER = 'x-flight-deck-secret';

export async function hookRoutes(app: FastifyInstance): Promise<void> {
  /*
   * The body is kept as text, whatever it claims to be, and parsed afterwards. A webhook's content
   * type is the sender's choice — GitHub sends form-encoded by default — and Fastify's JSON parser
   * would reject half of them before a workflow ever saw the bytes. Content type parsers are
   * encapsulated per plugin, so this applies to `/hooks/*` and to nothing else.
   */
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string', bodyLimit: BODY_LIMIT }, (_req, body, done) => {
    done(null, body);
  });

  /*
   * Fastify's own failures — an oversize body, most of all — arrive in Fastify's error shape, and
   * every other error this app produces is `{error:{message, detail, code}}` (CLAUDE.md rule 4).
   * The sender on the other end of a webhook is a machine that will log whatever it gets, so it
   * gets the same shape as everything else, with the real message kept as the detail.
   */
  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _req, reply) => {
    const status = err.statusCode ?? 500;
    const message =
      err.code === 'FST_ERR_CTP_BODY_TOO_LARGE'
        ? `A delivery can be at most ${BODY_LIMIT / 1024 / 1024} MB.`
        : err.message;
    reply.status(status).send({
      error: { message, ...(err.code ? { code: err.code } : {}), ...(message === err.message ? {} : { detail: err.message }) }
    });
  });

  app.post<{ Params: { '*': string }; Body: string }>('/hooks/*', async (req, reply) => {
    if (typeof req.headers.origin === 'string') {
      return forbidden(
        reply,
        'A webhook cannot be delivered from a web page.',
        `This request carried Origin: ${req.headers.origin}. Flight Deck listens on this machine, so a page in any tab could reach it; a real delivery from a service or a script sends no Origin header.`
      );
    }

    const path = normaliseHookPath(req.params['*']);
    if (!path) return notFound(reply, 'That is not a webhook path.', 'NO_HOOK');

    const matches = listening(path);
    if (matches.length === 0) {
      return notFound(reply, `No workflow listens on /hooks/${path}.`, 'NO_HOOK');
    }
    if (matches.length > 1) {
      return conflict(
        reply,
        `${matches.length} workflows listen on /hooks/${path}.`,
        'AMBIGUOUS_HOOK',
        `${matches.map((w) => w.name).join(', ')}. Give each of them its own path, then send this again.`
      );
    }

    const workflow = matches[0] as Workflow;
    const config = workflow.trigger.config as WebhookTriggerConfig;
    const secret = config.secret?.trim();
    if (secret && !carriesSecret(req.headers[SECRET_HEADER], req.query, secret)) {
      return unauthorized(
        reply,
        `"${workflow.name}" did not accept this delivery.`,
        `Send the secret as the ${SECRET_HEADER} header, or as ?secret= on the URL.`
      );
    }

    const started = runner.startRun(workflow, { kind: 'webhook', payload: payloadOf(req) });
    if ('problem' in started) {
      // 409 rather than 400: nothing is wrong with the delivery, the workflow is simply busy. A
      // sender that retries will get through once the run ends.
      return conflict(reply, started.problem, started.code);
    }
    reply.status(202);
    return { ok: true, runId: started.run.id, workflowId: workflow.id, workflowName: workflow.name };
  });

  /**
   * A GET is almost always someone checking the URL in a browser. Answering with the real reason
   * beats a 404 that reads like a typo — and GET stays unhandled on purpose, because an `<img>` tag
   * on any page can send one and nothing a page can send should start a run.
   */
  app.get<{ Params: { '*': string } }>('/hooks/*', async (req, reply) => {
    const path = normaliseHookPath(req.params['*']);
    const known = path ? listening(path).length > 0 : false;
    reply.status(405);
    return {
      error: {
        message: 'A webhook is delivered with POST.',
        code: 'METHOD_NOT_ALLOWED',
        detail: known
          ? `A workflow does listen on /hooks/${path ?? ''}. Send it a POST.`
          : 'No workflow listens here either. Check the path on the trigger node.'
      }
    };
  });
}

function listening(path: string): Workflow[] {
  return workflows
    .list()
    .filter(
      (workflow) =>
        workflow.trigger.kind === 'webhook' &&
        normaliseHookPath((workflow.trigger.config as WebhookTriggerConfig).path) === path
    );
}

function carriesSecret(header: unknown, query: unknown, expected: string): boolean {
  const given = typeof header === 'string' ? header : queryValue(query, 'secret');
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(expected);
  // Length is compared first because timingSafeEqual throws on a mismatch; a length is not the
  // secret, and nothing here is worth a constant-time length check.
  return a.length === b.length && timingSafeEqual(a, b);
}

function queryValue(query: unknown, name: string): string | undefined {
  if (typeof query !== 'object' || query === null) return undefined;
  const value = (query as Record<string, unknown>)[name];
  if (typeof value === 'string') return value;
  return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined;
}

/** What the steps can read: the body as sent, parsed if it can be, and the metadata around it. */
function payloadOf(req: { body?: string; headers: Record<string, unknown>; query: unknown }): TriggerPayload {
  const body = typeof req.body === 'string' ? req.body : '';
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (SECRET_HEADERS.includes(name.toLowerCase())) continue;
    if (typeof value === 'string') headers[name.toLowerCase()] = value;
  }
  const query: Record<string, string> = {};
  if (typeof req.query === 'object' && req.query !== null) {
    for (const [name, value] of Object.entries(req.query as Record<string, unknown>)) {
      if (name === 'secret') continue;
      if (typeof value === 'string') query[name] = value;
    }
  }
  return { body, json: parseBody(body, headers['content-type']), headers, query };
}

/**
 * Parse what can be parsed and say nothing when it cannot.
 *
 * A body that is neither JSON nor a form is still available whole as `{{ trigger.body }}`; only the
 * field-by-field access needs a shape, and inventing one for plain text would be a lie.
 */
function parseBody(body: string, contentType: string | undefined): unknown {
  const text = body.trim();
  if (!text) return undefined;
  const type = contentType?.toLowerCase() ?? '';
  if (type.includes('x-www-form-urlencoded')) {
    const form = Object.fromEntries(new URLSearchParams(text));
    // GitHub's form deliveries carry the whole event as one `payload` field; unwrap it, because
    // `{{ trigger.issue.title }}` is what the user will try first.
    const inner = typeof form.payload === 'string' ? tryJson(form.payload) : undefined;
    return inner ?? form;
  }
  if (type.includes('json') || text.startsWith('{') || text.startsWith('[')) return tryJson(text);
  return undefined;
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
