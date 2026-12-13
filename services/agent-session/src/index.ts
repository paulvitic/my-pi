/**
 * Entry point: configuration, startup, graceful shutdown.
 *
 *   node src/index.ts          (or: pnpm start:agent)
 *
 * Environment:
 *   PORT                      listen port on 127.0.0.1 (default 8787; 0 = let the system choose)
 *   AGENT_SESSION_MODEL       optional "provider/model-id" overriding Pi's default model
 *   AGENT_SESSION_STATE_DIR   service-owned credentials and caches
 *                             (default: $XDG_STATE_HOME or ~/.local/state, under my-pi/agent-session)
 *   AGENT_SESSION_PI_DIR      host Pi directory, read-only, for model definitions and the default model
 *                             (default: Pi's own agent directory)
 */

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentConfigError, createSessionFactory, type AgentOptions } from './agent.ts';
import { startServer, type RunningServer } from './server.ts';
import { SessionHost } from './session-host.ts';
import { SYSTEM_PROMPT } from './system-prompt.ts';
import type { SessionFactory } from './types.ts';

export const DEFAULT_PORT = 8787;
/** Where the compiled chat page lives (see the `build` script). */
export const DEFAULT_STATIC_DIR = join(import.meta.dirname, '..', 'dist', 'web');

export interface ServiceConfig {
  readonly port: number;
  readonly model?: string;
  readonly stateDir: string;
  readonly piDir?: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>, home: string = homedir()): ServiceConfig {
  const rawPort = env['PORT'];
  let port = DEFAULT_PORT;
  if (rawPort !== undefined && rawPort !== '') {
    port = Number(rawPort);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new ConfigError(`PORT must be a whole number from 0 to 65535 (got "${rawPort}").`);
    }
  }
  const stateBase = env['XDG_STATE_HOME'] || join(home, '.local', 'state');
  const model = env['AGENT_SESSION_MODEL'];
  const piDir = env['AGENT_SESSION_PI_DIR'];
  return {
    port,
    stateDir: env['AGENT_SESSION_STATE_DIR'] || join(stateBase, 'my-pi', 'agent-session'),
    ...(model ? { model } : {}),
    ...(piDir ? { piDir } : {}),
  };
}

export interface StartDeps {
  /** Replaces the real SDK-backed factory (tests). */
  readonly createFactory?: (options: AgentOptions) => Promise<SessionFactory>;
  readonly staticDir?: string;
  /** Called with human-readable startup lines. */
  readonly log?: (line: string) => void;
}

export interface RunningService {
  readonly url: string;
  readonly port: number;
  readonly host: SessionHost;
  close(): Promise<void>;
}

/** Fails fast (before binding any port) when the model is not usable. */
export async function startService(config: ServiceConfig, deps: StartDeps = {}): Promise<RunningService> {
  const log = deps.log ?? (() => {});
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 });
  // A neutral, empty working directory: no project config can be discovered from it.
  const cwd = mkdtempSync(join(tmpdir(), 'agent-session-'));

  let factory: SessionFactory;
  try {
    factory = await (deps.createFactory ?? ((o: AgentOptions) => createSessionFactory(o)))({
      cwd,
      stateDir: config.stateDir,
      systemPrompt: SYSTEM_PROMPT,
      ...(config.model ? { model: config.model } : {}),
      ...(config.piDir ? { piDir: config.piDir } : {}),
    });
  } catch (err) {
    rmSync(cwd, { recursive: true, force: true });
    throw err;
  }

  const host = new SessionHost(factory);
  let server: RunningServer;
  try {
    server = await startServer({ host, staticDir: deps.staticDir ?? DEFAULT_STATIC_DIR, port: config.port });
  } catch (err) {
    await host.dispose();
    rmSync(cwd, { recursive: true, force: true });
    throw err;
  }
  log(`Chat page: ${server.url}`);
  log(`State directory: ${config.stateDir}`);

  return {
    url: server.url,
    port: server.port,
    host,
    close: async () => {
      await server.close();
      await host.dispose();
      rmSync(cwd, { recursive: true, force: true });
    },
  };
}

/** Plain-language startup failure text. */
export function formatStartupError(err: unknown): string {
  if (err instanceof AgentConfigError || err instanceof ConfigError) return `Cannot start: ${err.message}`;
  if (err instanceof Error && 'code' in err && err.code === 'EADDRINUSE') {
    return 'Cannot start: that port is already in use. Choose another with PORT=<number>.';
  }
  return `Cannot start: ${err instanceof Error ? err.message : String(err)}`;
}

async function main(): Promise<void> {
  let service: RunningService;
  try {
    service = await startService(loadConfig(process.env), { log: (l) => console.log(l) });
  } catch (err) {
    console.error(formatStartupError(err));
    process.exit(1);
  }
  const stop = (): void => {
    const force = setTimeout(() => process.exit(1), 3000);
    force.unref();
    service.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
