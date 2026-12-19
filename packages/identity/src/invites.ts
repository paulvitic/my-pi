import * as crypto from 'node:crypto';
import type { DatabaseAdapter } from './adapter.ts';

/**
 * Errors thrown by invite operations.
 */
export class InviteError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
    this.name = 'InviteError';
  }
}

export class ExpiredInviteError extends InviteError {
  constructor() {
    super('Invite has expired', 'EXPIRED_INVITE');
    this.name = 'ExpiredInviteError';
  }
}

export class ConsumedInviteError extends InviteError {
  constructor() {
    super('Invite already consumed', 'CONSUMED_INVITE');
    this.name = 'ConsumedInviteError';
  }
}

export class InvalidInviteError extends InviteError {
  constructor() {
    super('Invalid invite token', 'INVALID_INVITE');
    this.name = 'InvalidInviteError';
  }
}

/**
 * Audit log entry for invite operations.
 * Structured JSON logged to stdout; captured by systemd/journald in production.
 */
interface InviteAuditEntry {
  timestamp: string;
  event: 'invite_minted' | 'invite_consumed';
  actor: string;
  note?: string;
  expiresAt?: string;
}

function logInviteAudit(entry: InviteAuditEntry): void {
  console.log(JSON.stringify({ type: 'identity_audit', ...entry }));
}

/**
 * Mint a new invite token. Returns the raw token (shown once).
 * Delegates to DatabaseAdapter for token generation + storage.
 *
 * @param adapter - DatabaseAdapter instance
 * @param expiresAt - Expiration date for the invite
 * @param note - Optional note (e.g., "for Alice")
 * @returns Raw invite token string (base64url-encoded 256-bit random)
 */
export async function mintInvite(
  adapter: DatabaseAdapter,
  expiresAt: Date,
  note?: string,
): Promise<string> {
  // Adapter handles token generation, hashing, and persistence
  const rawToken = await adapter.createInvite(expiresAt, note);

  // Audit log (task 3.3)
  logInviteAudit({
    timestamp: new Date().toISOString(),
    event: 'invite_minted',
    actor: 'owner',
    note,
    expiresAt: expiresAt.toISOString(),
  });

  return rawToken;
}

/**
 * Consume an invite: validate it hasn't expired or been used, mark as consumed,
 * and bind to the specified user ID.
 *
 * @param adapter - DatabaseAdapter instance
 * @param rawToken - Raw invite token from URL/body
 * @param userId - User ID to bind this invite to
 */
export async function consumeInvite(
  adapter: DatabaseAdapter,
  rawToken: string,
  userId: string,
): Promise<void> {
  if (!rawToken || typeof rawToken !== 'string') {
    throw new InvalidInviteError();
  }

  // Compute hash of provided token
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest();

  // Look up the invite
  const invite = await adapter.getInvite(tokenHash);
  if (!invite) {
    throw new InvalidInviteError();
  }

  // Check expiry
  if (new Date(invite.expiresAt) < new Date()) {
    throw new ExpiredInviteError();
  }

  // Check if already consumed
  if (invite.consumedAt) {
    throw new ConsumedInviteError();
  }

  // Mark as consumed and bind to user
  await adapter.consumeInvite(tokenHash, userId);
}