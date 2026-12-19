import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresDatabaseAdapter } from '../packages/identity/src/adapters/postgres.ts';

const DATABASE_URL = process.env.DATABASE_URL || 
  'postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity_test';

test('PostgresDatabaseAdapter: create and retrieve user', async (t) => {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  
  try {
    // Ensure clean state
    await pool.query('DELETE FROM sessions');
    await pool.query('DELETE FROM passkey_credentials');
    await pool.query('DELETE FROM invites');
    await pool.query('DELETE FROM users');

    const adapter = new PostgresDatabaseAdapter(pool);

    // Create user
    const user = await adapter.createUser('Test User');
    assert.ok(user.id);
    assert.equal(user.displayName, 'Test User');
    assert.ok(user.createdAt instanceof Date);

    // Retrieve by ID
    const retrieved = await adapter.getUserById(user.id);
    assert.ok(retrieved);
    assert.equal(retrieved.id, user.id);
    assert.equal(retrieved.displayName, 'Test User');

    console.log(`✓ Created and retrieved user: ${user.id}`);
  } finally {
    await pool.end();
  }
});

test('PostgresDatabaseAdapter: session lifecycle', async (t) => {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  
  try {
    await pool.query('DELETE FROM sessions');
    await pool.query('DELETE FROM users');

    const adapter = new PostgresDatabaseAdapter(pool);
    const user = await adapter.createUser('Session Test User');

    // Create session
    const token = await adapter.createSession(user.id);
    assert.ok(token);

    // Validate session
    const validation = await adapter.validateSession(token);
    assert.ok(validation);
    assert.equal(validation.userId, user.id);

    // Revoke session
    await adapter.revokeSession(token);

    // Validate after revocation should fail
    const afterRevoke = await adapter.validateSession(token);
    assert.equal(afterRevoke, null);

    console.log(`✓ Session lifecycle works correctly`);
  } finally {
    await pool.end();
  }
});