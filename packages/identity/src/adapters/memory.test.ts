import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { InMemoryDatabaseAdapter } from './memory.ts';

test('User CRUD: create and retrieve by ID', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user = await adapter.createUser('Alice');

  assert.equal(user.displayName, 'Alice');
  assert.ok(user.id);
  assert.ok(user.createdAt instanceof Date);

  const retrieved = await adapter.getUserById(user.id);
  assert.deepStrictEqual(retrieved, user);
});

test('User CRUD: return null for non-existent user', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const result = await adapter.getUserById('nonexistent-id');
  assert.equal(result, null);
});

test('Passkey: save and retrieve credential', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user = await adapter.createUser('Bob');

  const credId = randomBytes(32);
  const pubKey = randomBytes(64);

  await adapter.savePasskey(user.id, {
    userId: user.id,
    credentialId: credId,
    publicKey: pubKey,
    signCount: 0,
  });

  const retrieved = await adapter.getPasskeyByCredentialId(credId);
  assert.ok(retrieved);
  assert.equal(retrieved.userId, user.id);
  assert.deepStrictEqual(retrieved.credentialId, credId);
  assert.deepStrictEqual(retrieved.publicKey, pubKey);
  assert.equal(retrieved.signCount, 0);
});

test('Passkey: return null for non-existent credential', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const result = await adapter.getPasskeyByCredentialId(randomBytes(32));
  assert.equal(result, null);
});

test('Session: create, validate, and revoke', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user = await adapter.createUser('Charlie');

  // Create session
  const token = await adapter.createSession(user.id);
  assert.ok(token);
  assert.equal(typeof token, 'string');

  // Validate session
  const validation = await adapter.validateSession(token);
  assert.ok(validation);
  assert.equal(validation.userId, user.id);

  // Revoke session
  await adapter.revokeSession(token);

  // Validate after revocation should fail
  const afterRevoke = await adapter.validateSession(token);
  assert.equal(afterRevoke, null);
});

test('Session: reject invalid tokens', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const result = await adapter.validateSession('invalid-token-string');
  assert.equal(result, null);
});

test('Invite: mint, retrieve, and consume', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  // Mint invite
  const rawToken = await adapter.createInvite(expiresAt, 'Test invite');
  assert.ok(rawToken);

  // Retrieve invite by hash
  const tokenHash = createHash('sha256').update(rawToken).digest();
  const invite = await adapter.getInvite(tokenHash);
  assert.ok(invite);
  assert.equal(invite.note, 'Test invite');
  assert.deepStrictEqual(invite.expiresAt, expiresAt);
  assert.equal(invite.consumedAt, undefined);

  // Consume invite with a new user
  const user = await adapter.createUser('Dave');
  await adapter.consumeInvite(tokenHash, user.id);

  // Verify consumed state
  const consumedInvite = await adapter.getInvite(tokenHash);
  assert.ok(consumedInvite.consumedAt instanceof Date);
  assert.equal(consumedInvite.consumedByUserId, user.id);
});

test('Invite: reject consuming already-consumed invite', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const rawToken = await adapter.createInvite(expiresAt);
  const tokenHash = createHash('sha256').update(rawToken).digest();

  const user1 = await adapter.createUser('Eve');
  await adapter.consumeInvite(tokenHash, user1.id);

  // Second consumption should throw
  await assert.rejects(
    () => adapter.consumeInvite(tokenHash, user1.id),
    /already consumed/
  );
});

test('Invite: reject expired invites', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000); // yesterday
  const rawToken = await adapter.createInvite(pastDate);
  const tokenHash = createHash('sha256').update(rawToken).digest();

  const user = await adapter.createUser('Frank');

  await assert.rejects(
    () => adapter.consumeInvite(tokenHash, user.id),
    /expired/
  );
});