import type { User, PasskeyCredential, Invite } from './domain.ts';

/**
 * Database adapter contract for identity persistence.
 * Implementations: PostgreSQL (production), in-memory (testing).
 */
export interface DatabaseAdapter {
  // User operations
  getUserById(id: string): Promise<User | null>;
  createUser(displayName: string): Promise<User>;

  // Passkey credential operations
  getPasskeyByCredentialId(credentialId: Buffer): Promise<PasskeyCredential | null>;
  savePasskey(userId: string, cred: Omit<PasskeyCredential, 'id' | 'createdAt'>): Promise<void>;

  // Session operations
  createSession(userId: string): Promise<string>; // returns raw token once
  validateSession(token: string): Promise<{ userId: string } | null>;
  revokeSession(token: string): Promise<void>;
  /** Revoke all active sessions for a user (bulk revoke, task 5.3). Returns count of revoked sessions. */
  revokeAllSessionsForUser(userId: string): Promise<number>;

  // Invite operations
  consumeInvite(tokenHash: Buffer, userId: string): Promise<void>;
  createInvite(expiresAt: Date, note?: string): Promise<string>; // returns raw token once
  getInvite(tokenHash: Buffer): Promise<Invite | null>;
}