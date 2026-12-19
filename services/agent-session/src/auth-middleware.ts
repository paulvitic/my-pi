/**
 * Authentication middleware for agent-session HTTP API (design D5, change add-user-identity-and-beta-access).
 *
 * When IDENTITY_ENABLED=true and a DatabaseAdapter is supplied, protected routes require a valid
 * `Authorization: Bearer <token>` header verified via packages/identity. When identity is disabled
 * the middleware is a passthrough and behavior is unchanged from before the identity work.
 *
 * This module depends on the DatabaseAdapter *interface* only — no pg import here — so unit tests
 * can inject the in-memory adapter without a database.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyBearerToken, InvalidTokenError, type UserContext, type DatabaseAdapter } from '@my-pi/identity';

export interface AuthOptions {
  /** IDENTITY_ENABLED — when false everything passes through unauthenticated. */
  readonly enabled: boolean;
  /** Required when enabled; the persistence backend for session validation. */
  readonly adapter?: DatabaseAdapter;
}

export interface AuthOutcome {
  /** True when the request was authorized (passthrough counts as authorized). */
  readonly ok: boolean;
  /** The authenticated user, or undefined when identity is disabled (implicit local user). */
  readonly user?: UserContext;
}

/** Routes that never require authentication (auth flow itself + static assets are handled elsewhere). */
const PUBLIC_API_PATHS: ReadonlySet<string> = new Set(['/api/auth/challenge', '/api/auth/register', '/api/auth/login']);

/** Extract the bearer token from the Authorization header, or null. */
export function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers['authorization'];
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Authorize a request against the given options.
 * Returns `{ ok: true }` when identity is disabled; otherwise validates the bearer token.
 */
export async function authorizeRequest(req: IncomingMessage, options: AuthOptions): Promise<AuthOutcome> {
  if (!options.enabled) return { ok: true };
  if (!options.adapter) {
    // Misconfiguration: identity enabled but no adapter. Fail closed.
    throw new InvalidTokenError();
  }
  const token = extractBearerToken(req);
  if (!token) throw new InvalidTokenError();
  const user = await verifyBearerToken(token, options.adapter);
  return { ok: true, user };
}

/** Whether this API path is exempt from authentication (the auth endpoints themselves). */
export function isPublicApiPath(path: string): boolean {
  return PUBLIC_API_PATHS.has(path);
}

/** Send a 401 Unauthorized JSON response using the server's safe-header style. */
export function sendUnauthorized(res: ServerResponse): void {
  const body = JSON.stringify({ error: 'unauthorized' });
  res.writeHead(401, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}