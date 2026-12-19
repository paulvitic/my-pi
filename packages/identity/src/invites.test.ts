import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mintInvite, consumeInvite, ExpiredInviteError, ConsumedInviteError, InvalidInviteError } from './invites.ts';
import { InMemoryDatabaseAdapter } from './adapters/memory.ts';

test('mintInvite: generates unique tokens', async () => {
  const adapter = new InMemoryDatabaseAdapter();

  const token1 = await mintInvite(adapter, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), 'first');
  const token2 = await mintInvite(adapter, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), 'second');

  assert.ok(token1);
  assert.ok(token2);
  assert.notEqual(token1, token2);
});

test('consumeInvite: valid invite succeeds', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  
  // Create user to bind to
  const user = await adapter.createUser('Test User');
  
  // Mint an invite
  const token = await mintInvite(adapter, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));

  // Consume should succeed
  await consumeInvite(adapter, token, user.id);

  // Verify it's marked as consumed in DB (via getInvite)
  // We can't easily check this without exposing internal state, but the absence of error confirms success
});

test('consumeInvite: expired invite throws ExpiredInviteError', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user = await adapter.createUser('Test User');

  // Mint an invite that already expired
  const pastDate = new Date(Date.now() - 1000);
  const token = await mintInvite(adapter, pastDate);

  await assert.rejects(
    () => consumeInvite(adapter, token, user.id),
    ExpiredInviteError
  );
});

test('consumeInvite: reused invite throws ConsumedInviteError', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user1 = await adapter.createUser('User One');
  const user2 = await adapter.createUser('User Two');

  const token = await mintInvite(adapter, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));

  // First consumption succeeds
  await consumeInvite(adapter, token, user1.id);

  // Second consumption should fail
  await assert.rejects(
    () => consumeInvite(adapter, token, user2.id),
    ConsumedInviteError
  );
});

test('consumeInvite: invalid token throws InvalidInviteError', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user = await adapter.createUser('Test User');

  await assert.rejects(
    () => consumeInvite(adapter, 'nonexistent-token', user.id),
    InvalidInviteError
  );
});

test('consumeInvite: empty token throws InvalidInviteError', async () => {
  const adapter = new InMemoryDatabaseAdapter();
  const user = await adapter.createUser('Test User');

  await assert.rejects(
    () => consumeInvite(adapter, '', user.id),
    InvalidInviteError
  );
});