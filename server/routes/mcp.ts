/**
 * The MCP endpoint, for `claude` processes this app started.
 *
 * Not under `/api`: like `/hooks`, the caller is not the Flight Deck page. It is bound to 127.0.0.1
 * with the rest of the server and has no auth, which is the same trade the whole app makes — one
 * machine, one user, nothing listening to the outside.
 *
 * The transport is the simple half of MCP's streamable HTTP: a JSON-RPC message in a POST body, a
 * JSON-RPC response in the reply. This server never pushes to a client, so it offers no event
 * stream and says so plainly when one is asked for, rather than holding a socket open forever.
 */
import type { FastifyInstance } from 'fastify';
import { handleRpc } from '../mcp.js';

export async function mcpRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: unknown }>('/mcp', async (req, reply) => {
    const body = req.body;

    // A client may batch messages into an array. Notifications answer with nothing, so a batch of
    // only notifications leaves an empty list — which is 202 and no body, not an empty array.
    if (Array.isArray(body)) {
      const responses = body.map((message) => handleRpc(message ?? {})).filter((response) => response !== null);
      if (responses.length === 0) return reply.status(202).send();
      return reply.send(responses);
    }

    if (typeof body !== 'object' || body === null) {
      return reply.status(400).send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } });
    }

    const response = handleRpc(body);
    if (!response) return reply.status(202).send();
    return reply.send(response);
  });

  // 405 rather than 404: the path is right, the method is not. A client reading this knows to stop
  // trying to open a stream instead of concluding the server is not there.
  app.get('/mcp', async (_req, reply) =>
    reply.status(405).send({ error: { message: 'This MCP server does not offer an event stream.' } })
  );
}
