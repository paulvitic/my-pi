/**
 * Per-user credential storage (design D3). Values are encrypted with AES-256-GCM before they reach
 * PostgreSQL; the key comes from CREDENTIAL_ENCRYPTION_KEY and is never logged. Each ciphertext is
 * bound to its (user, type) as additional authenticated data, so a row copied to another user or
 * type fails to decrypt.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { CREDENTIAL_TYPES, type CredentialType } from './types.ts';

const KEY_BYTES = 32;
const IV_BYTES = 12;

export class CredentialKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialKeyError';
  }
}

/** Reads the 32-byte key from base64 (44 chars) or hex (64 chars). Never echoes the value in errors. */
export function parseEncryptionKey(raw: string | undefined): Buffer {
  if (raw === undefined || raw.trim() === '') {
    throw new CredentialKeyError('CREDENTIAL_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32');
  }
  const value = raw.trim();
  const key = /^[0-9a-fA-F]{64}$/.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new CredentialKeyError(`CREDENTIAL_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes (got ${key.length}). Generate one with: openssl rand -base64 32`);
  }
  return key;
}

export interface EncryptedValue {
  readonly encrypted: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
}

const aad = (userId: string, type: CredentialType): Buffer => Buffer.from(`${userId}:${type}`, 'utf8');

export function encryptValue(key: Buffer, userId: string, type: CredentialType, plaintext: string): EncryptedValue {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(userId, type));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { encrypted, iv, authTag: cipher.getAuthTag() };
}

/** Throws if the data was tampered with, belongs to another user/type, or the key is wrong. */
export function decryptValue(key: Buffer, userId: string, type: CredentialType, value: EncryptedValue): string {
  const decipher = createDecipheriv('aes-256-gcm', key, value.iv);
  decipher.setAAD(aad(userId, type));
  decipher.setAuthTag(value.authTag);
  return Buffer.concat([decipher.update(value.encrypted), decipher.final()]).toString('utf8');
}

export interface CredentialStore {
  storeCredential(userId: string, type: CredentialType, plaintextValue: string): Promise<void>;
  /** The user's own credential, or null. There is no way to read another user's. */
  getCredential(userId: string, type: CredentialType): Promise<string | null>;
  deleteCredential(userId: string, type: CredentialType): Promise<void>;
}

function assertType(type: string): asserts type is CredentialType {
  if (!(CREDENTIAL_TYPES as readonly string[]).includes(type)) throw new Error(`unknown credential type: ${type}`);
}

export class PostgresCredentialStore implements CredentialStore {
  readonly #pool: pg.Pool;
  readonly #key: Buffer;

  constructor(pool: pg.Pool, key: Buffer) {
    if (key.length !== KEY_BYTES) throw new CredentialKeyError(`encryption key must be ${KEY_BYTES} bytes`);
    this.#pool = pool;
    this.#key = key;
  }

  async storeCredential(userId: string, type: CredentialType, plaintextValue: string): Promise<void> {
    assertType(type);
    const { encrypted, iv, authTag } = encryptValue(this.#key, userId, type, plaintextValue);
    await this.#pool.query(
      `INSERT INTO user_credentials (user_id, credential_type, encrypted_value, iv, auth_tag)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, credential_type)
       DO UPDATE SET encrypted_value = $3, iv = $4, auth_tag = $5, updated_at = now()`,
      [userId, type, encrypted, iv, authTag],
    );
  }

  async getCredential(userId: string, type: CredentialType): Promise<string | null> {
    assertType(type);
    const res = await this.#pool.query<{ encrypted_value: Buffer; iv: Buffer; auth_tag: Buffer }>(
      'SELECT encrypted_value, iv, auth_tag FROM user_credentials WHERE user_id = $1 AND credential_type = $2',
      [userId, type],
    );
    const row = res.rows[0];
    if (!row) return null;
    return decryptValue(this.#key, userId, type, { encrypted: row.encrypted_value, iv: row.iv, authTag: row.auth_tag });
  }

  async deleteCredential(userId: string, type: CredentialType): Promise<void> {
    assertType(type);
    await this.#pool.query('DELETE FROM user_credentials WHERE user_id = $1 AND credential_type = $2', [userId, type]);
  }
}
