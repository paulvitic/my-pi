/**
 * Authentication middleware for agent-session HTTP API.
 * 
 * When IDENTITY_ENABLED=true, validates bearer tokens via packages/identity.
 * When false or unset, passes through without authentication (current behavior).
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyBearerToken, InvalidTokenError, type UserContext } from '@my-pi/identity';
import type { DatabaseAdapter } from '@my-pi/identity';

export interface AuthMiddlewareOptions {
  readonly enabled: boolean;
  readonly adapter?: DatabaseAdapter;
}

export interface AuthenticatedRequest extends IncomingMessage {
  user?: UserContext;
}

/**
 * Create an auth middleware function based on configuration.
 * Returns a validator that either checks bearer token or passes through.
 */
export function createAuthMiddleware(options: AuthMiddlewareOptions) {
  if (!options.enabled || !options.adapter) {
    // Identity disabled: no-op passthrough
    return async (_req: AuthenticatedRequest): Promise<UserContext | null> => null;
  }

  return async (req: AuthenticatedRequest): Promise<UserContext | null> => {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new InvalidTokenError();
    }

    const token = authHeader.slice(7); // Remove "Bearer " prefix
    return await verifyBearerToken(token, options.adapter);
  };
}

/**
 * Send a 401 Unauthorized response.
 */
export function sendUnauthorized(res: ServerResponse): void {
  res.writeHead(401, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': 'application/json; charset=utf-8',
  });
  res.end(JSON.stringify({ error: 'unauthorized' }));
}