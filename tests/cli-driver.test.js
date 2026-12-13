/**
 * CLI driver integration test (UAT gap fix).
 *
 * Proves the interactive CLI (src/server/cli.js) can actually drive the
 * approval flow end-to-end: spawn the CLI server, pair a simulated extension,
 * then send `propose` / `exec` commands through its stdin and assert the
 * results and audit trail. This is the automated equivalent of the manual
 * UAT loop a human would perform against the popup.
 */

import { test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.join(__dirname, '..', 'services', 'connection-manager', 'cli.js');
const TEST_PORT = 8799;

/** Spawn the CLI server on a test port and capture its pairing code + output. */
function spawnCli() {
  const child = spawn('node', [CLI_PATH], {
    env: { ...process.env, PORT: String(TEST_PORT) },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let stdout = '';
  let pairingCode = null;
  const codePromise = new Promise((resolve) => {
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      if (!pairingCode) {
        const m = text.match(/Pairing code:\s*([0-9a-f]{8})/);
        if (m) { pairingCode = m[1]; resolve(m[1]); }
      }
    });
  });

  return { child, codePromise, getStdout: () => stdout };
}

/** Poll until the CLI server is accepting connections on TEST_PORT. */
async function waitForServerReady(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const probe = new WebSocket(`ws://127.0.0.1:${port}`);
      await new Promise((resolve, reject) => {
        probe.on('open', () => { probe.close(); resolve(); });
        probe.on('error', reject);
      });
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`CLI server never became ready on port ${port}`);
}

/** Send a line to the CLI's stdin and wait until stdout matches matchRe. */
function sendLine(cli, line, matchRe, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      cli.child.stdout.off('data', onData);
      reject(new Error(`Timed out waiting for ${matchRe} after "${line}". Got:\n${buf}`));
    }, timeoutMs);
    const onData = (chunk) => {
      buf += chunk.toString();
      if (matchRe.test(buf)) {
        clearTimeout(timer);
        cli.child.stdout.off('data', onData);
        resolve(buf);
      }
    };
    cli.child.stdout.on('data', onData);
    if (line !== null && line !== undefined) {
      cli.child.stdin.write(line + '\n');
    }
  });
}

/**
 * Start the CLI server, wait until it is listening, capture the pairing code,
 * and pair a simulated extension that echoes back a success result for any
 * propose/command it receives. Returns { cli, extSocket, code, onMessage }.
 */
async function startCli() {
  const cli = spawnCli();
  const code = await cli.codePromise;
  await waitForServerReady(TEST_PORT);

  const extSocket = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
  await new Promise((r, j) => { extSocket.on('open', r); extSocket.on('error', j); });
  await new Promise((resolve) => {
    extSocket.once('message', () => resolve());
    extSocket.send(JSON.stringify({ type: 'pair', token: code }));
  });

  // Default behavior: auto-accept every proposal / command with success.
  let onMessage = null;
  extSocket.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (onMessage && onMessage(msg, extSocket)) return; // custom handler took over
    if (msg.type === 'propose' || msg.type === 'command') {
      setTimeout(() => {
        extSocket.send(JSON.stringify({
          type: 'result', id: msg.id, outcome: 'success', data: { value: 'ok', selector: '#x' }
        }));
      }, 30);
    }
  });

  return { cli, extSocket, code, setOnMessage: (fn) => { onMessage = fn; } };
}

test('cli: propose → accept drives approval flow and audits accepted+executed', async () => {
  const { cli, extSocket, code } = await startCli();
  try {
    assert.match(code, /^[0-9a-f]{8}$/, 'CLI should print an 8-char hex pairing code');

    // Drive a proposal through the CLI; the paired extension auto-accepts.
    const out = await sendLine(
      cli,
      `propose write-field {"selector":"#email","value":"u@e.com"} "UAT fill email"`,
      /Result:\s*outcome=success/
    );
    assert.match(out, /outcome=success/, 'CLI should report success for an accepted proposal');
    assert.match(out, /id=[0-9a-f-]{36}/, 'CLI should print the proposal correlation id');

    // Audit trail must show proposed → accepted → executed under one id
    const auditOut = await sendLine(cli, 'audit', /accepted/);
    assert.match(auditOut, /\[proposed\]/, 'audit shows the proposed dispatch');
    assert.match(auditOut, /approval=accepted/, 'audit records the accepted decision');
    assert.match(auditOut, /exec=success/, 'audit records the execution outcome');
  } finally {
    extSocket.close();
    cli.child.kill('SIGTERM');
  }
});

test('cli: propose → reject sends rejected result without execution', async () => {
  const { cli, extSocket } = await startCli();
  let executed = false;
  try {
    // Custom handler: reject proposals, and flag any stray command.
    extSocket.removeAllListeners('message');
    extSocket.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'propose') {
        setTimeout(() => {
          extSocket.send(JSON.stringify({ type: 'result', id: msg.id, outcome: 'rejected' }));
        }, 30);
      }
      if (msg.type === 'command') executed = true; // should never happen on reject
    });

    const out = await sendLine(cli, `propose navigate {"url":"https://x.example"} "UAT reject"`, /Result:\s*outcome=rejected/);
    assert.match(out, /outcome=rejected/, 'CLI should report rejected');

    const auditOut = await sendLine(cli, 'audit', /rejected/);
    assert.match(auditOut, /approval=rejected/, 'audit records the rejected decision');
    assert.strictEqual(executed, false, 'no command should execute on rejection');
  } finally {
    extSocket.close();
    cli.child.kill('SIGTERM');
  }
});

test('cli: exec dispatches a direct command and returns its result', async () => {
  const { cli, extSocket } = await startCli();
  try {
    // Custom handler: answer commands with a known field value.
    extSocket.removeAllListeners('message');
    extSocket.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'command') {
        setTimeout(() => {
          extSocket.send(JSON.stringify({
            type: 'result', id: msg.id, outcome: 'success', data: { value: 'field-value' }
          }));
        }, 30);
      }
    });

    // Wait for the full response including the data line that follows it.
    const out = await sendLine(cli, `exec read-field {"selector":"#email"}`, /"value":"field-value"/);
    assert.match(out, /outcome=success/, 'CLI should report success for a direct command');
    assert.match(out, /data:/, 'CLI should print a data line with the result payload');
    assert.match(out, /"value":"field-value"/, 'CLI should surface the returned field value');
  } finally {
    extSocket.close();
    cli.child.kill('SIGTERM');
  }
});
test('cli: exec of a page mutation is refused (must be proposed) and never reaches the extension', async () => {
  const { cli, extSocket, setOnMessage } = await startCli();
  let reached = false;
  setOnMessage((msg) => { if (msg.type === 'command' || msg.type === 'propose') reached = true; return false; });
  try {
    const out = await sendLine(cli, `exec write-field {"selector":"#a","value":"v"}`, /Error:/);
    assert.match(out, /Error: approval-required/);
    assert.strictEqual(reached, false);
  } finally {
    extSocket.close();
    cli.child.kill('SIGTERM');
  }
});
