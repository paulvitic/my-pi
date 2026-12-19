import * as crypto from 'node:crypto';
import pg from 'pg';
import type { DatabaseAdapter } from '../adapter.ts';
import type { User, PasskeyCredential, Invite } from '../domain.ts';

/**
 * PostgreSQL-backed DatabaseAdapter for production use.
 * Requires a live Postgres connection with identity schema applied.
 */
export class PostgresDatabaseAdapter implements DatabaseAdapter {
  private pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async getUserById(id: string): Promise<User | null> {
    const result = await this.pool.query(
      'SELECT id, display_name, created_at FROM users WHERE id = $1',
      [id]
    );
    if (result.rows.length === 0) return null;
    
    const row = result.rows[0];
    return {
      id: row.id,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  async createUser(displayName: string): Promise<User> {
    const result = await this.pool.query(
      'INSERT INTO users (display_name) VALUES ($1) RETURNING id, display_name, created_at',
      [displayName]
    );
    const row = result.rows[0];
    return {
      id: row.id,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  async getPasskeyByCredentialId(credentialId: Buffer): Promise<PasskeyCredential | null> {
    const result = await this.pool.query(
      `SELECT id, user_id, credential_id, public_key, sign_count, created_at 
       FROM passkey_credentials 
       WHERE credential_id = $1`,
      [credentialId]
    );
    if (result.rows.length === 0) return null;

    const row = result.rows[0];
    return {
      id: row.id,
      userId: row.user_id,
      credentialId: row.credential_id,
      publicKey: row.public_key,
      signCount: parseInt(row.sign_count, 10),
      createdAt: row.created_at,
    };
  }

  async savePasskey(userId: string, cred: Omit<PasskeyCredential, 'id' | 'createdAt'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO passkey_credentials (user_id, credential_id, public_key, sign_count)
       VALUES ($1, $2, $3, $4)`,
      [userId, cred.credentialId, cred.publicKey, cred.signCount]
    );
  }

  async createSession(userId: string): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest();

    await this.pool.query(
      'INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)',
      [tokenHash, userId]
    );

    return rawToken;
  }

  async validateSession(token: string): Promise<{ userId: string } | null> {
    const tokenHash = crypto.createHash('sha256').update(token).digest();
    
    const result = await this.pool.query(
      `SELECT user_id, last_used_at 
       FROM sessions 
       WHERE token_hash = $1`,
      [tokenHash]
    );

    if (result.rows.length === 0) return null;

    const row = result.rows[0];
    const lastUsedAt = new Date(row.last_used_at);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    // Check expiration
    if (lastUsedAt < thirtyDaysAgo) {
      await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
      return null;
    }

    // Sliding expiration: update lastUsedAt
    await this.pool.query(
      'UPDATE sessions SET last_used_at = NOW() WHERE token_hash = $1',
      [tokenHash]
    );

    return { userId: row.user_id };
  }

  async revokeSession(token: string): Promise<void> {
    const tokenHash = crypto.createHash('sha256').update(token).digest();
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }

  async revokeAllSessionsForUser(userId: string): Promise<number> {
    const result = await this.pool.query(
      'DELETE FROM sessions WHERE user_id = $1',
      [userId]
    );
    return result.rowCount ?? 0;
  }

  async consumeInvite(tokenHash: Buffer, userId: string): Promise<void> {
    const result = await this.pool.query(
      `SELECT consumed_at, expires_at 
       FROM invites 
       WHERE token_hash = $1`,
      [tokenHash]
    );

    if (result.rows.length === 0) throw new Error('Invite not found');

    const row = result.rows[0];
    if (row.consumed_at) throw new Error('Invite already consumed');
    if (new Date(row.expires_at) < new Date()) throw new Error('Invite expired');

    await this.pool.query(
      `UPDATE invites 
       SET consumed_at = NOW(), consumed_by_user_id = $2 
       WHERE token_hash = $1`,
      [tokenHash, userId]
    );
  }

  async createInvite(expiresAt: Date, note?: string): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest();

    await this.pool.query(
      `INSERT INTO invites (token_hash, created_by, note, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [tokenHash, 'owner', note ?? null, expiresAt]
    );

    return rawToken;
  }

  async getInvite(tokenHash: Buffer): Promise<Invite | null> {
    const result = await this.pool.query(
      `SELECT token_hash, created_by, note, expires_at, consumed_at, consumed_by_user_id, created_at
       FROM invites 
       WHERE token_hash = $1`,
      [tokenHash]
    );

    if (result.rows.length === 0) return null;

    const row = result.rows[0];
    return {
      tokenHash: row.token_hash,
      createdBy: row.created_by,
      note: row.note ?? undefined,
      expiresAt: row.expires_at,
      consumedAt: row.consumed_at ?? undefined,
      consumedByUserId: row.consumed_by_user_id ?? undefined,
      createdAt: row.created_at,
    };
  }
}