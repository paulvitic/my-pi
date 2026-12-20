import * as crypto from 'node:crypto';
import {
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import type { DatabaseAdapter } from './adapter.ts';
import type { UserContext } from './domain.ts';

/**
 * Errors thrown by authentication operations.
 */
export class AuthError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
    this.name = 'AuthError';
  }
}

export class InvalidChallengeError extends AuthError {
  constructor() {
    super('Invalid or expired challenge', 'INVALID_CHALLENGE');
    this.name = 'InvalidChallengeError';
  }
}

export class ChallengeReplayError extends AuthError {
  constructor() {
    super('Challenge already used', 'CHALLENGE_REPLAY');
    this.name = 'ChallengeReplayError';
  }
}

interface PendingChallenge {
  id: string;
  createdAt: Date;
  used: boolean;
}

/**
 * In-memory challenge store with TTL enforcement.
 * Challenges are single-use and expire after 5 minutes.
 */
class ChallengeStore {
  private challenges = new Map<string, PendingChallenge>();
  private readonly ttlMs = 5 * 60 * 1000; // 5 minutes

  create(): PendingChallenge {
    // WebAuthn spec requires base64url encoding; store in that format so verification matches.
    const id = crypto.randomBytes(32).toString('base64url');
    const challenge: PendingChallenge = {
      id,
      createdAt: new Date(),
      used: false,
    };
    this.challenges.set(id, challenge);
    return challenge;
  }

  consume(challengeId: string): PendingChallenge | null {
    const challenge = this.challenges.get(challengeId);
    if (!challenge) return null;

    // Check expiry
    const now = new Date();
    if (now.getTime() - challenge.createdAt.getTime() > this.ttlMs) {
      this.challenges.delete(challengeId);
      return null;
    }

    // Mark as used (single-use enforcement)
    if (challenge.used) {
      throw new ChallengeReplayError();
    }

    challenge.used = true;
    return challenge;
  }

  add(challengeId: string): void {
    this.challenges.set(challengeId, {
      id: challengeId,
      createdAt: new Date(),
      used: false,
    });
  }

  cleanup(): void {
    const now = new Date();
    for (const [id, challenge] of this.challenges.entries()) {
      if (now.getTime() - challenge.createdAt.getTime() > this.ttlMs) {
        this.challenges.delete(id);
      }
    }
  }
}

const challengeStore = new ChallengeStore();

// Periodic cleanup every minute (unref'd so it doesn't keep the process alive)
const cleanupTimer = setInterval(() => challengeStore.cleanup(), 60 * 1000);
cleanupTimer.unref();

/** Add an existing challenge ID to the store (for use with library-generated challenges). */
export function addChallengeToStore(challengeId: string): void {
  challengeStore.add(challengeId);
}

/**
 * Generate a new WebAuthn challenge.
 * Returns the challenge ID to be included in registration/authentication requests.
 */
export function generateChallenge(): string {
  const challenge = challengeStore.create();
  return challenge.id;
}

/**
 * Consume (validate + mark used) a challenge.
 * Throws if invalid, expired, or already used.
 */
export function consumeChallenge(challengeId: string): void {
  const result = challengeStore.consume(challengeId);
  if (!result) {
    throw new InvalidChallengeError();
  }
}

// ---------------------------------------------------------------------------
// WebAuthn registration & authentication verification
// ---------------------------------------------------------------------------

export interface WebAuthnConfig {
  rpName: string;
  rpID: string;
  origin: string | string[];
}

/**
 * Verify a WebAuthn registration response and persist the credential.
 * Returns the new user's context on success.
 */
export async function verifyAndSaveRegistration(
  config: WebAuthnConfig,
  adapter: DatabaseAdapter,
  challengeId: string,
  userId: string,
  displayName: string,
  response: RegistrationResponseJSON,
): Promise<UserContext> {
  consumeChallenge(challengeId);

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challengeId,
      expectedOrigin: config.origin,
      expectedRPID: config.rpID,
      requireUserPresence: true,
      requireUserVerification: true,
    });
  } catch (err) {
    console.error('[auth] WebAuthn registration verification threw:', err);
    throw err;
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw new AuthError('Registration verification failed', 'REGISTRATION_FAILED');
  }

  const cred = verification.registrationInfo.credential;

  await adapter.savePasskey(userId, {
    userId,
    credentialId: Buffer.from(cred.id, 'base64url'),
    publicKey: Buffer.from(cred.publicKey),
    signCount: cred.counter,
  });

  return { userId, displayName };
}

/**
 * Verify a WebAuthn authentication (login) assertion.
 * On success, creates a session and returns the raw token + user context.
 */
export async function verifyAuthentication(
  config: WebAuthnConfig,
  adapter: DatabaseAdapter,
  challengeId: string,
  response: AuthenticationResponseJSON,
): Promise<{ token: string; user: UserContext }> {
  consumeChallenge(challengeId);

  // Look up the credential by its ID
  const credentialIdBuf = Buffer.from(response.id, 'base64url');
  const storedCred = await adapter.getPasskeyByCredentialId(credentialIdBuf);
  if (!storedCred) {
    throw new AuthError('Credential not found', 'CREDENTIAL_NOT_FOUND');
  }

  const user = await adapter.getUserById(storedCred.userId);
  if (!user) {
    throw new AuthError('User not found for credential', 'USER_NOT_FOUND');
  }

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challengeId,
    expectedOrigin: config.origin,
    expectedRPID: config.rpID,
    credential: {
      id: response.id,
      publicKey: new Uint8Array(storedCred.publicKey),
      counter: storedCred.signCount,
    },
    requireUserVerification: true,
  });

  if (!verification.verified) {
    throw new AuthError('Authentication verification failed', 'AUTHENTICATION_FAILED');
  }

  const token = await adapter.createSession(storedCred.userId);

  return {
    token,
    user: { userId: user.id, displayName: user.displayName },
  };
}

// ---------------------------------------------------------------------------
// Session management (public API)
// ---------------------------------------------------------------------------

/**
 * Create a new session for an existing user. Returns the raw opaque token.
 */
export async function createSession(
  adapter: DatabaseAdapter,
  userId: string,
): Promise<string> {
  return adapter.createSession(userId);
}

/**
 * Validate a bearer token. Returns the user context or null if invalid/expired.
 */
export async function validateSession(
  adapter: DatabaseAdapter,
  token: string,
): Promise<UserContext | null> {
  const result = await adapter.validateSession(token);
  if (!result) return null;

  const user = await adapter.getUserById(result.userId);
  if (!user) return null;

  return { userId: user.id, displayName: user.displayName };
}

/**
 * Revoke (delete) a session by its raw token.
 */
export async function revokeSession(
  adapter: DatabaseAdapter,
  token: string,
): Promise<void> {
  await adapter.revokeSession(token);
}