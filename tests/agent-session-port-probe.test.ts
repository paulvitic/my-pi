import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portInUse } from '../services/agent-session/src/index.ts';
import { freePort, occupy } from './helpers/agent-session-env.ts';

test('portInUse: true while something listens on the port, false once it is free', async () => {
  const port = await freePort();
  assert.equal(await portInUse(port), false);
  const blocker = await occupy(port);
  assert.equal(await portInUse(port), true);
  await new Promise<void>((r) => blocker.close(() => r()));
  assert.equal(await portInUse(port), false);
});
