import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { freePort, occupy } from './helpers/agent-session-env.ts';

const root = join(import.meta.dirname, '..', 'services', 'connection-manager');

for (const entry of ['index.js', 'mcp-stdio.js']) {
  test(`connection-manager ${entry}: a busy port gives one plain message and exit status 1, no stack trace`, async () => {
    const port = await freePort();
    const blocker = await occupy(port);
    try {
      const r = spawnSync(process.execPath, [join(root, entry)], { env: { ...process.env, PORT: String(port) }, encoding: 'utf8', timeout: 10_000, input: '' });
      assert.equal(r.status, 1);
      const out = `${r.stdout}${r.stderr}`;
      assert.match(out, new RegExp(`port ${port} is already in use`));
      assert.match(out, /another browser-control or connection-manager process is probably running/i);
      assert.doesNotMatch(out, /Unhandled 'error' event|setupListenHandle|at Server\./);
      if (entry === 'mcp-stdio.js') assert.equal(r.stdout, '', 'stdout stays clean: it is the protocol channel');
    } finally {
      blocker.close();
    }
  });
}

test('connection-manager: starting a second instance while the first runs is reported plainly', async () => {
  const port = await freePort();
  const first = spawn(process.execPath, [join(root, 'index.js')], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('first instance did not start')), 8000);
      first.stdout.on('data', (d: Buffer) => { if (/listening/.test(String(d))) { clearTimeout(t); resolve(); } });
      first.on('exit', () => reject(new Error('first instance exited')));
    });
    const second = spawnSync(process.execPath, [join(root, 'index.js')], { env: { ...process.env, PORT: String(port) }, encoding: 'utf8', timeout: 10_000 });
    assert.equal(second.status, 1);
    assert.match(`${second.stdout}${second.stderr}`, new RegExp(`port ${port} is already in use`));
    assert.doesNotMatch(`${second.stdout}${second.stderr}`, /Unhandled 'error' event/);
  } finally {
    first.kill('SIGTERM');
  }
});
