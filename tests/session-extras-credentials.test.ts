import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import {
  CredentialKeyError, decryptValue, encryptValue, parseEncryptionKey, PostgresCredentialStore,
} from '../services/agent-session/src/session-extras/credential-store.ts';

const key = randomBytes(32);

test('crypto: key is validated (presence, size, formats) without echoing it', () => {
  assert.throws(() => parseEncryptionKey(undefined), CredentialKeyError);
  assert.throws(() => parseEncryptionKey(''), /not set/);
  assert.throws(() => parseEncryptionKey('c2hvcnQ='), /32 bytes/);
  assert.equal(parseEncryptionKey(key.toString('base64')).equals(key), true);
  assert.equal(parseEncryptionKey(key.toString('hex')).equals(key), true);
  try { parseEncryptionKey('c2hvcnQ='); } catch (e) { assert.doesNotMatch(String(e), /c2hvcnQ/); }
});

test('crypto: round trip, and a different IV every time', () => {
  const a = encryptValue(key, 'u', 'github_pat', 'ghp_secret');
  const b = encryptValue(key, 'u', 'github_pat', 'ghp_secret');
  assert.equal(decryptValue(key, 'u', 'github_pat', a), 'ghp_secret');
  assert.notDeepEqual(a.iv, b.iv);
  assert.doesNotMatch(a.encrypted.toString('utf8'), /ghp_secret/);
});

test('crypto: tampering, wrong key, and moving a row to another user or type are detected', () => {
  const v = encryptValue(key, 'u', 'github_pat', 'ghp_secret');
  const flipped = Buffer.from(v.encrypted); flipped[0] = flipped[0]! ^ 1;
  assert.throws(() => decryptValue(key, 'u', 'github_pat', { ...v, encrypted: flipped }));
  const tag = Buffer.from(v.authTag); tag[0] = tag[0]! ^ 1;
  assert.throws(() => decryptValue(key, 'u', 'github_pat', { ...v, authTag: tag }));
  assert.throws(() => decryptValue(randomBytes(32), 'u', 'github_pat', v));
  assert.throws(() => decryptValue(key, 'other', 'github_pat', v));
  assert.throws(() => decryptValue(key, 'u', 'google_oauth', v));
});

const DATABASE_URL = process.env['DATABASE_URL'] || 'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity';
const pool = new pg.Pool({ connectionString: DATABASE_URL });
after(() => pool.end());

test('store: store, get, overwrite, delete and user isolation against PostgreSQL', async () => {
  const store = new PostgresCredentialStore(pool, key);
  const made: string[] = [];
  const user = async (name: string) => {
    const r = await pool.query<{ id: string }>('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [name]);
    made.push(r.rows[0]!.id);
    return r.rows[0]!.id;
  };
  try {
    const a = await user('cred-test-a');
    const b = await user('cred-test-b');

    assert.equal(await store.getCredential(a, 'google_oauth'), null);
    await store.storeCredential(a, 'google_oauth', 'token-A');
    assert.equal(await store.getCredential(a, 'google_oauth'), 'token-A');

    // User B cannot see A's credential
    assert.equal(await store.getCredential(b, 'google_oauth'), null);

    // Stored encrypted: the plaintext is nowhere in the row
    const raw = await pool.query('SELECT encrypted_value FROM user_credentials WHERE user_id = $1', [a]);
    assert.equal(raw.rows[0].encrypted_value.toString('utf8').includes('token-A'), false);

    // Overwrite, then delete
    await store.storeCredential(a, 'google_oauth', 'token-A2');
    assert.equal(await store.getCredential(a, 'google_oauth'), 'token-A2');
    await store.storeCredential(b, 'google_oauth', 'token-B');
    await store.deleteCredential(a, 'google_oauth');
    assert.equal(await store.getCredential(a, 'google_oauth'), null);
    assert.equal(await store.getCredential(b, 'google_oauth'), 'token-B');

    // A row moved to another user does not decrypt
    await store.storeCredential(a, 'github_pat', 'pat-A');
    await pool.query(`UPDATE user_credentials SET user_id = $1 WHERE user_id = $2 AND credential_type = 'github_pat'`, [b, a]);
    await assert.rejects(store.getCredential(b, 'github_pat'));
  } finally {
    if (made.length > 0) await pool.query('DELETE FROM users WHERE id = ANY($1)', [made]);
  }
});
