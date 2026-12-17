import type { FastifyReply } from 'fastify';
import type { ApiError } from '@shared/types';

/**
 * One error shape for every failure, so the client has a single path for handling them
 * and always has something real to show. `detail` carries raw stderr from git or claude
 * and is never summarised or rewritten — see CLAUDE.md rule 4.
 */
function fail(reply: FastifyReply, status: number, message: string, code?: string, detail?: string): ApiError {
  reply.status(status);
  return { error: { message, ...(code ? { code } : {}), ...(detail ? { detail } : {}) } };
}

export function badRequest(reply: FastifyReply, message: string, code?: string, detail?: string): ApiError {
  return fail(reply, 400, message, code, detail);
}

export function notFound(reply: FastifyReply, message: string, code?: string): ApiError {
  return fail(reply, 404, message, code);
}

/** A delivery that did not carry the secret its workflow asks for. */
export function unauthorized(reply: FastifyReply, message: string, detail?: string): ApiError {
  return fail(reply, 401, message, 'UNAUTHORIZED', detail);
}

/** A request this server will not accept from where it came from. */
export function forbidden(reply: FastifyReply, message: string, detail?: string): ApiError {
  return fail(reply, 403, message, 'FORBIDDEN', detail);
}

/** The thing asked for cannot happen in the state the server is in — a run already going, say. */
export function conflict(reply: FastifyReply, message: string, code?: string, detail?: string): ApiError {
  return fail(reply, 409, message, code, detail);
}

export function serverError(reply: FastifyReply, message: string, detail?: string, code?: string): ApiError {
  return fail(reply, 500, message, code, detail);
}
