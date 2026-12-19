import * as crypto from 'node:crypto';
import type { DatabaseAdapter } from '../adapter.ts';
import type { User, PasskeyCredential, Invite } from '../domain.ts';

interface StoredPasskey {
  id: string;
  userId: string;
  credentialId: Buffer;
  publicKey: Buffer;
  signCount: number;
  createdAt: Date;
}

interface StoredSession {
  tokenHash: Buffer;
  userId: string;
  createdAt: Date;
  lastUsedAt: Date;
}

interface StoredInvite {
  tokenHash: Buffer;
  createdBy: string;
  note?: string;
  expiresAt: Date;
  consumedAt?: Date;
  consumedByUserId?: string;
  createdAt: Date;
}

/**
 * In-memory DatabaseAdapter for testing.
 * All data is stored in Maps; no persistence across process restarts.
 */
export class InMemoryDatabaseAdapter implements DatabaseAdapter {
  private users = new Map<string, User>();
  private passkeys = new Map<string, StoredPasskey>(); // key = credentialId hex
  private sessions = new Map<string, StoredSession>(); // key = tokenHash hex
  private invites = new Map<string, StoredInvite>(); // key = tokenHash hex

  async getUserById(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }

  async createUser(displayName: string): Promise<User> {
    const user: User = {
      id: crypto.randomUUID(),
      displayName,
      createdAt: new Date(),
    };
    this.users.set(user.id, user);
    return user;
  }

  async getPasskeyByCredentialId(credentialId: Buffer): Promise<PasskeyCredential | null> {
    const key = credentialId.toString('hex');
    const pk = this.passkeys.get(key);
    if (!pk) return null;
    return { ...pk };
  }

  async savePasskey(userId: string, cred: Omit<PasskeyCredential, 'id' | 'createdAt'>): Promise<void> {
    const stored: StoredPasskey = {
      id: crypto.randomUUID(),
      userId,
      credentialId: cred.credentialId,
      publicKey: cred.publicKey,
      signCount: cred.signCount,
      createdAt: new Date(),
    };
    this.passkeys.set(cred.credentialId.toString('hex'), stored);
  }

  async createSession(userId: string): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest();

    this.sessions.set(tokenHash.toString('hex'), {
      tokenHash,
      userId,
      createdAt: new Date(),
      lastUsedAt: new Date(),
    });

    return rawToken;
  }

  async validateSession(token: string): Promise<{ userId: string } | null> {
    const tokenHash = crypto.createHash('sha256').update(token).digest();
    const session = this.sessions.get(tokenHash.toString('hex'));
    if (!session) return null;

    // Check expiration (30 days from last use)
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    if (session.lastUsedAt.getTime() < thirtyDaysAgo) {
      this.sessions.delete(tokenHash.toString('hex'));
      return null;
    }

    // Sliding expiration: update lastUsedAt
    session.lastUsedAt = new Date();
    return { userId: session.userId };
  }

  async revokeSession(token: string): Promise<void> {
    const tokenHash = crypto.createHash('sha256').update(token).digest();
    this.sessions.delete(tokenHash.toString('hex'));
  }

  async revokeAllSessionsForUser(userId: string): Promise<number> {
    let count = 0;
    for (const [key, session] of this.sessions) {
      if (session.userId === userId) {
        this.sessions.delete(key);
        count++;
      }
    }
    return count;
  }

  async consumeInvite(tokenHash: Buffer, userId: string): Promise<void> {
    const invite = this.invites.get(tokenHash.toString('hex'));
    if (!invite) throw new Error('Invite not found');
    if (invite.consumedAt) throw new Error('Invite already consumed');
    if (invite.expiresAt < new Date()) throw new Error('Invite expired');

    invite.consumedAt = new Date();
    invite.consumedByUserId = userId;
  }

  async createInvite(expiresAt: Date, note?: string): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest();

    this.invites.set(tokenHash.toString('hex'), {
      tokenHash,
      createdBy: 'owner',
      note,
      expiresAt,
      createdAt: new Date(),
    });

    return rawToken;
  }

  async getInvite(tokenHash: Buffer): Promise<Invite | null> {
    const inv = this.invites.get(tokenHash.toString('hex'));
    return inv ? { ...inv } : null;
  }
}