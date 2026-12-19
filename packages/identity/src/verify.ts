import type { DatabaseAdapter } from './adapter.ts';
import type { UserContext } from './domain.ts';
import { AuthError, validateSession } from './auth.ts';

export class InvalidTokenError extends AuthError {
  constructor() {
    super('Invalid or expired bearer token', 'INVALID_TOKEN');
    this.name = 'InvalidTokenError';
  }
}

/**
 * Verify a bearer token and return the authenticated user context.
 * This is the primary public API for consuming services that need to
 * authenticate requests via Identity-Bearer header.
 *
 * @param token - Raw opaque session token from Identity-Bearer header
 * @param adapter - DatabaseAdapter instance (provided by consuming service)
 * @returns UserContext with userId and displayName
 * @throws InvalidTokenError if token is invalid, expired, or revoked
 */
export async function verifyBearerToken(
  token: string,
  adapter: DatabaseAdapter,
): Promise<UserContext> {
  if (!token || typeof token !== 'string') {
    throw new InvalidTokenError();
  }

  const userContext = await validateSession(adapter, token);
  if (!userContext) {
    throw new InvalidTokenError();
  }

  return userContext;
}