/**
 * Opt-in live smoke check: builds the real isolated session, sends one prompt to the
 * configured model, and prints the streamed reply and the tool names used.
 *
 *   AGENT_SESSION_LIVE=1 pnpm smoke:agent                       # default Pi model
 *   AGENT_SESSION_LIVE=1 AGENT_SESSION_MODEL=provider/id pnpm smoke:agent
 *   AGENT_SESSION_LIVE=1 SMOKE_PROMPT="..." pnpm smoke:agent
 *   AGENT_SESSION_LIVE=1 SMOKE_BROWSER=1 pnpm smoke:agent       # include the browser-control tools
 *                                                               # (BROWSER_CONTROL_PORT=<n> if 8765 is taken)
 *
 * Not part of `pnpm test`: it needs a reachable model and can take minutes.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentConfigError, createSessionFactory } from './agent.ts';
import { browserControlServer, loadConfig } from './index.ts';
import { SessionHost } from './session-host.ts';
import { SYSTEM_PROMPT } from './system-prompt.ts';

if (!process.env['AGENT_SESSION_LIVE']) {
  console.log('smoke: skipped (set AGENT_SESSION_LIVE=1 to run against the configured model).');
  process.exit(0);
}

const cwd = mkdtempSync(join(tmpdir(), 'agent-session-smoke-'));
const stateDir = process.env['AGENT_SESSION_STATE_DIR'] ?? mkdtempSync(join(tmpdir(), 'agent-session-state-'));
const prompt = process.env['SMOKE_PROMPT'] ?? 'In one short sentence, what can you help me with?';
const model = process.env['AGENT_SESSION_MODEL'];

let exitCode = 0;
try {
  const started = Date.now();
  const factory = await createSessionFactory({
    cwd,
    stateDir,
    ...(process.env['AGENT_SESSION_PI_DIR'] ? { piDir: process.env['AGENT_SESSION_PI_DIR'] } : {}),
    systemPrompt: SYSTEM_PROMPT,
    ...(model ? { model } : {}),
    ...(process.env['SMOKE_BROWSER'] ? { mcpServers: [browserControlServer({ ...loadConfig(process.env), stateDir })] } : {}),
    onToolsUnavailable: (m) => console.error(`smoke: warning: ${m}`),
  });
  console.log(`smoke: model resolved in ${Date.now() - started} ms`);

  const host = new SessionHost(factory);
  const tools: string[] = [];
  let reply = '';
  host.subscribe((e) => {
    if (e.type === 'text-delta') {
      reply += e.delta;
      process.stdout.write(e.delta);
    } else if (e.type === 'tool-start') {
      tools.push(`${e.name}${e.approval ? ' (awaits approval)' : ''}`);
    } else if (e.type === 'error') {
      console.error(`\nsmoke: error event: ${e.message}`);
      exitCode = 1;
    }
  });

  console.log(`smoke: prompt: ${prompt}\n`);
  const t0 = Date.now();
  host.send(prompt);
  await host.whenIdle();
  console.log(`\n\nsmoke: run finished in ${Date.now() - t0} ms; reply ${reply.length} characters; tools used: ${tools.join(', ') || 'none'}`);
  if (!reply.trim() && tools.length === 0) exitCode = 1;
  await host.dispose();
} catch (err) {
  console.error(err instanceof AgentConfigError ? `smoke: configuration problem: ${err.message}` : `smoke: failed: ${String(err)}`);
  exitCode = 1;
} finally {
  rmSync(cwd, { recursive: true, force: true });
  if (!process.env['AGENT_SESSION_STATE_DIR']) rmSync(stateDir, { recursive: true, force: true });
}
process.exit(exitCode);
