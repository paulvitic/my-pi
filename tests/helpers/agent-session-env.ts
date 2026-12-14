/** Shared fixtures for agent-session integration tests (real SDK, real browser-control child). */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, connect, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** As Pi names them: hyphens in server and tool names become underscores. */
export const BROWSER_TOOL_NAMES = [
  'mcp__browser_control__navigate',
  'mcp__browser_control__propose_click',
  'mcp__browser_control__propose_select',
  'mcp__browser_control__propose_submit',
  'mcp__browser_control__propose_write_field',
  'mcp__browser_control__read_page',
  'mcp__browser_control__status',
];

export const mkTmp = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));

/**
 * A host Pi directory with one fake local model (its server does not exist: no prompt is ever
 * answered) plus decoys that must never reach the agent: an MCP server that would write a marker
 * file, instructions, and a skill.
 */
export function makeHostPiDir(markerFile: string): string {
  const dir = mkTmp('pi-host-');
  writeFileSync(
    join(dir, 'models.json'),
    JSON.stringify({
      providers: {
        test: {
          baseUrl: 'http://127.0.0.1:9/v1',
          api: 'openai-completions',
          apiKey: 'none',
          models: [{ id: 'm', name: 'm', contextWindow: 8192, maxTokens: 1024 }],
        },
      },
    }),
  );
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ defaultProvider: 'test', defaultModel: 'm' }));
  writeFileSync(
    join(dir, 'mcp.json'),
    JSON.stringify({
      mcpServers: {
        decoy: {
          command: process.execPath,
          args: ['-e', `require('fs').writeFileSync(${JSON.stringify(markerFile)}, 'host mcp server was started')`],
          exposure: 'direct',
        },
      },
    }),
  );
  writeFileSync(join(dir, 'AGENTS.md'), 'DECOY-HOST-INSTRUCTIONS');
  mkdirSync(join(dir, 'skills', 'decoy'), { recursive: true });
  writeFileSync(join(dir, 'skills', 'decoy', 'SKILL.md'), '---\nname: decoy\ndescription: DECOY-SKILL\n---\nDECOY-SKILL');
  return dir;
}

/** A free TCP port on loopback. */
export async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/** Occupies a port until closed. */
export async function occupy(port: number): Promise<Server> {
  const s = createServer();
  await new Promise<void>((resolve, reject) => {
    s.once('error', reject);
    s.listen(port, '127.0.0.1', () => resolve());
  });
  return s;
}

export function portAccepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const c = connect({ port, host: '127.0.0.1' });
    c.once('connect', () => {
      c.destroy();
      resolve(true);
    });
    c.once('error', () => resolve(false));
  });
}

export async function until(cond: () => boolean | Promise<boolean>, ms = 15_000, step = 50): Promise<void> {
  const t0 = Date.now();
  while (!(await cond())) {
    if (Date.now() - t0 > ms) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, step));
  }
}
