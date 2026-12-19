import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyBearerToken, InvalidTokenError } from './verify.ts';
import { InMemoryDatabaseAdapter } from './adapters/memory.ts';

test('verifyBearerToken: valid token returns user context', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  
  // Create a user and session
  const user = await adapter.createUser('Test User');
  const token = await adapter.createSession(user.id);

  // Verify should succeed
  const context = await verifyBearerToken(token, adapter);
  
  assert.equal(context.userId, user.id);
  assert.equal(context.displayName, 'Test User');
});

test('verifyBearerToken: invalid token throws InvalidTokenError', async () => {
  const adapter = new InMemoryDatabaseAdapter();

  await assert.rejects(
    () => verifyBearerToken('invalid-token-string', adapter),
    InvalidTokenError
  );
});

test('verifyBearerToken: empty token throws InvalidTokenError', async () => {
  const adapter = new InMemoryDatabaseAdapter();

  await assert.rejects(
    () => verifyBearerToken('', adapter),
    InvalidTokenError
  );
});

test('verifyBearerToken: revoked token throws InvalidTokenError', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  
  const user = await adapter.createUser('Test User');
  const token = await adapter.createSession(user.id);

  // Revoke the session
  await adapter.revokeSession(token);

  // Verification should fail
  await assert.rejects(
    () => verifyBearerToken(token, adapter),
    InvalidTokenError
  );
});