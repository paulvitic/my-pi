/**
 * Auth routes for the agent-session HTTP server (task group 4, change add-user-identity-and-beta-access).
 *
 * Implements the /api/auth/* endpoint family:
 *   POST /api/auth/challenge  — mint a WebAuthn challenge (register or authenticate)
 *   POST /api/auth/register   — validate invite, verify registration, create user + passkey + session
 *   POST /api/auth/login      — verify authentication assertion, return session token
 *
 * The router is deliberately framework-free: it receives raw requests from the server's
 * handler and writes responses directly. Identity logic lives in @my-pi/identity; this
 * module only wires HTTP plumbing to it.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import {
  addChallengeToStore,
  createSession,
  verifyAndSaveRegistration,
  verifyAuthentication,
  consumeInvite,
  AuthError,
  InvalidChallengeError,
  InviteError,
  type DatabaseAdapter,
  type UserContext,
} from '@my-pi/identity';
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';


import type { AuthRouteHandler } from './server.ts';

export interface AuthRoutesOptions {
  readonly adapter: DatabaseAdapter;
  /** Relying-party name shown in the passkey prompt. */
  readonly rpName: string;
  /** Relying-party id (domain or host portion of origin). */
  readonly rpID: string;
  /** Expected origin(s) for WebAuthn verification. */
  readonly origin: string | string[];
}

/** Send a JSON response with the server's safe-header style. */
function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

/** Read and parse the request body as JSON. Returns undefined when unparseable/oversized. */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) return undefined; // auth payloads are small
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/**
 * Build the /api/auth/* route handler.
 * Only call this when identity is enabled; the server gates the prefix on auth.enabled.
 */
export function createAuthRoutes(options: AuthRoutesOptions): AuthRouteHandler {
  const { adapter, rpName, rpID, origin } = options;
  const webauthnConfig = { rpName, rpID, origin };

  return {
    async handle(path: string, method: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
      if (method !== 'POST') return sendJson(res, 405, { error: 'method-not-allowed' });
      if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
        return sendJson(res, 415, { error: 'json-required' });
      }

      const body = await readJsonBody(req);
      if (body === undefined) return sendJson(res, 400, { error: 'invalid-json' });

      switch (path) {
        case '/api/auth/challenge':
          return handleChallenge(body, res);
        case '/api/auth/register':
          return handleRegister(body, res);
        case '/api/auth/login':
          return handleLogin(body, res);
        default:
          return sendJson(res, 404, { error: 'not-found' });
      }
    },
  };

  /** POST /api/auth/challenge — mint a WebAuthn challenge and return browser options. */
  async function handleChallenge(body: Record<string, unknown>, res: ServerResponse): Promise<void> {
    const mode = str(body['mode']);
    if (mode !== 'register' && mode !== 'authenticate') {
      return sendJson(res, 400, { error: 'mode-required' });
    }

    try {
      if (mode === 'register') {
        try {
          const opts = await generateRegistrationOptions({
            rpName,
            rpID,
            userName: `user-${crypto.randomBytes(4).toString('hex')}`,
            userDisplayName: 'My Pi User',
            timeout: 60_000,
            attestationType: 'none',
            authenticatorSelection: {
              residentKey: 'preferred',
              userVerification: 'required',
            },
          });
          // Extract the library-generated base64url challenge and add it to our store.
          const challengeId = opts.challenge as string;
          addChallengeToStore(challengeId);
          return sendJson(res, 200, { mode, options: opts, challengeId });
        } catch (genErr) {
          console.error('[auth] Error generating registration options:', genErr);
          throw genErr;
        }
      }

      // authenticate mode: the client picks a credential; login verifies it.
      // Let the library generate its own challenge to avoid double-encoding issues.
      const opts = await generateAuthenticationOptions({
        rpID,
        timeout: 60_000,
        userVerification: 'required',
      });
      // Extract the base64url challenge from the returned options and store it.
      const challengeId = opts.challenge as string;
      addChallengeToStore(challengeId);
      return sendJson(res, 200, { mode, options: opts, challengeId });
    } catch (err) {
      if (err instanceof InvalidChallengeError) return sendJson(res, 400, { error: 'invalid-challenge' });
      return sendJson(res, 500, { error: 'internal' });
    }
  }

  /** POST /api/auth/register — validate invite, verify WebAuthn registration, create user + session. */
  async function handleRegister(body: Record<string, unknown>, res: ServerResponse): Promise<void> {
    const challengeId = str(body['challengeId']);
    const inviteToken = str(body['inviteToken']);
    const displayName = str(body['displayName'])?.trim();
    const response = body['response'] as RegistrationResponseJSON | undefined;

    if (!challengeId || !inviteToken || !displayName || !response) {
      return sendJson(res, 400, { error: 'missing-fields' });
    }
    if (displayName.length > 100) return sendJson(res, 400, { error: 'display-name-too-long' });

    try {
      // 1. Create the user row first (generates the userId we'll use everywhere).
      const user = await adapter.createUser(displayName);

      // 2. Validate and consume the invite, binding it to the newly-created user.
      await consumeInvite(adapter, inviteToken, user.id);

      // 3. Verify the WebAuthn registration response and save the credential.
      await verifyAndSaveRegistration(webauthnConfig, adapter, challengeId, user.id, user.displayName, response);

      // 4. Create a session so the user is immediately logged in.
      const token = await createSession(adapter, user.id);

      const ctx: UserContext = { userId: user.id, displayName: user.displayName };
      return sendJson(res, 200, { ok: true, user: ctx, token });
    } catch (err) {
      if (err instanceof InviteError) {
        return sendJson(res, 400, { error: err.code.toLowerCase().replace(/_/g, '-') });
      }
      if (err instanceof InvalidChallengeError) return sendJson(res, 400, { error: 'invalid-challenge' });
      if (err instanceof AuthError) return sendJson(res, 400, { error: 'registration-failed' });
      return sendJson(res, 500, { error: 'internal' });
    }
  }

  /** POST /api/auth/login — verify WebAuthn assertion, return session token. */
  async function handleLogin(body: Record<string, unknown>, res: ServerResponse): Promise<void> {
    const challengeId = str(body['challengeId']);
    const response = body['response'] as AuthenticationResponseJSON | undefined;

    if (!challengeId || !response) return sendJson(res, 400, { error: 'missing-fields' });


    try {
      const result = await verifyAuthentication(webauthnConfig, adapter, challengeId, response);
      return sendJson(res, 200, { ok: true, user: result.user, token: result.token });
    } catch (err) {
      console.error('[auth] Login failed:', err);
      if (err instanceof InvalidChallengeError) return sendJson(res, 400, { error: 'invalid-challenge' });
      if (err instanceof AuthError) return sendJson(res, 401, { error: 'authentication-failed' });
      return sendJson(res, 500, { error: 'internal' });
    }
  }
}