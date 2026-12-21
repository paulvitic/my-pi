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
 *   BROWSER_CONTROL_PORT      WebSocket port the browser extension connects to (default 8765)
 *   IDENTITY_ENABLED          "true" enables passkey authentication (default: off); requires DATABASE_URL
 *   DATABASE_URL              Postgres connection string for identity persistence (required when enabled)
 *   MAX_RUN_MS                a run longer than this is stopped (default 1200000 = 20 minutes)
 *   ENABLE_SESSION_EXTRAS     "true" adds the session extras tools (`local__*`) to the agent (default: off)
 *   SESSION_EXTRAS_CONFIG     session-extras registry file (default: session-extras.config.yaml next to this service)
 *   KNOWLEDGE_URL             URL of the Knowledge MCP service (for example http://127.0.0.1:8790/mcp); unset = no memory tools
 *   KNOWLEDGE_TOKEN_SECRET    secret (at least 32 bytes) shared with the knowledge service to sign who the conversation's owner is
 *   CREDENTIAL_ENCRYPTION_KEY 32-byte key (base64 or hex) for stored per-user tool credentials; needs identity
 *   IDENTITY_ORIGIN           Origin WebAuthn verifies against (default http://localhost:<port>; override for non-loopback)
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PostgresDatabaseAdapter } from '@my-pi/identity';
import { createServer as createNetServer } from 'node:net';
import { AgentConfigError, MCP_SERVER_NAME, createSessionFactory, type AgentOptions, type McpServerDefinition, type StdioMcpServerDefinition } from './agent.ts';
import { createAuthRoutes } from './auth-routes.ts';
import { CredentialKeyError, parseEncryptionKey, PostgresCredentialStore, type CredentialStore } from './session-extras/credential-store.ts';
import { createSessionExtras } from './session-extras/session-extras.ts';
import { watchPairingCode } from './pairing-watch.ts';
import { startServer, type AuditEntry, type RunningServer } from './server.ts';
import { SessionRegistry } from './session-registry.ts';
import type { SessionHost } from './session-host.ts';
import { BROWSER_TOOLS_UNAVAILABLE_NOTE, SYSTEM_PROMPT } from './system-prompt.ts';
import type { SessionContext, SessionFactory } from './types.ts';

export const DEFAULT_PORT = 8787;
export const DEFAULT_BROWSER_CONTROL_PORT = 8765;
/** Default session-extras registry. */
export const DEFAULT_SESSION_EXTRAS_CONFIG = join(import.meta.dirname, '..', 'session-extras.config.yaml');
/** Pre-rename default file name, still honoured for one release when the new file is absent. */
export const DEPRECATED_TOOLS_GATEWAY_CONFIG = join(import.meta.dirname, '..', 'tools-gateway.config.yaml');

/** The configured path, else the default; falls back to the deprecated file name when only that exists. */
export function resolveSessionExtrasConfigPath(configured: string | undefined, exists: (p: string) => boolean = existsSync): { path: string; warning?: string } {
  if (configured) return { path: configured };
  if (!exists(DEFAULT_SESSION_EXTRAS_CONFIG) && exists(DEPRECATED_TOOLS_GATEWAY_CONFIG)) {
    return { path: DEPRECATED_TOOLS_GATEWAY_CONFIG, warning: 'tools-gateway.config.yaml is deprecated; rename it to session-extras.config.yaml.' };
  }
  return { path: DEFAULT_SESSION_EXTRAS_CONFIG };
}
/** Where the compiled chat page lives (see the `build` script). */
export const DEFAULT_STATIC_DIR = join(import.meta.dirname, '..', 'dist', 'web');

export interface ServiceConfig {
  readonly port: number;
  /** WebSocket port of the browser-control server that the extension connects to. */
  readonly browserControlPort: number;
  readonly model?: string;
  readonly stateDir: string;
  readonly piDir?: string;
  /** IDENTITY_ENABLED — passkey authentication on protected endpoints (default off). */
  readonly identityEnabled?: boolean;
  /** Postgres connection string for identity persistence; required when identityEnabled. */
  readonly databaseUrl?: string;
  /** Origin WebAuthn verifies against (default http://localhost:<port>). */
  readonly identityOrigin?: string;
  /** ENABLE_SESSION_EXTRAS — register session extras in every conversation (default off). */
  readonly sessionExtrasEnabled?: boolean;
  /** MAX_RUN_MS — a run longer than this is stopped (default 20 minutes). */
  readonly maxRunMs?: number;
  /** Path of the session-extras registry (default: session-extras.config.yaml next to this service). */
  readonly sessionExtrasConfig?: string;
  /** Notices about deprecated setting names that were honoured; logged at startup. */
  readonly deprecations?: readonly string[];
  /** CREDENTIAL_ENCRYPTION_KEY, as given (validated at startup when session extras and identity are on). */
  readonly credentialEncryptionKey?: string;
}

/** How long to wait for the identity database to answer before refusing to start. */
export const DATABASE_CHECK_TIMEOUT_MS = 3000;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parsePort(name: string, raw: string | undefined, fallback: number, min: number): number {
  if (raw === undefined || raw === '') return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < min || port > 65535) {
    throw new ConfigError(`${name} must be a whole number from ${min} to 65535 (got "${raw}").`);
  }
  return port;
}

function parsePositiveMs(name: string, raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1000) throw new ConfigError(`${name} must be a whole number of milliseconds, at least 1000 (got "${raw}").`);
  return n;
}

function parseBool(name: string, raw: string | undefined): boolean {
  if (raw === undefined || raw === '') return false;
  const lower = raw.trim().toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  throw new ConfigError(`${name} must be "true" or "false" (got "${raw}").`);
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>, home: string = homedir()): ServiceConfig {
  const port = parsePort('PORT', env['PORT'], DEFAULT_PORT, 0);
  const browserControlPort = parsePort('BROWSER_CONTROL_PORT', env['BROWSER_CONTROL_PORT'], DEFAULT_BROWSER_CONTROL_PORT, 1);
  const stateBase = env['XDG_STATE_HOME'] || join(home, '.local', 'state');
  const model = env['AGENT_SESSION_MODEL'];
  const piDir = env['AGENT_SESSION_PI_DIR'];
  const identityEnabled = parseBool('IDENTITY_ENABLED', env['IDENTITY_ENABLED']);
  const databaseUrl = env['DATABASE_URL'] ?? '';
  const identityOrigin = env['IDENTITY_ORIGIN'];
  // Deprecated names (one release): the new name wins when both are set.
  const deprecations: string[] = [];
  const renamed = (current: string, old: string): string | undefined => {
    if (env[current] !== undefined && env[current] !== '') return env[current];
    if (env[old] === undefined || env[old] === '') return undefined;
    deprecations.push(`${old} is deprecated; use ${current}.`);
    return env[old];
  };
  const sessionExtrasEnabled = parseBool('ENABLE_SESSION_EXTRAS', renamed('ENABLE_SESSION_EXTRAS', 'ENABLE_TOOLS_GATEWAY'));
  const sessionExtrasConfig = renamed('SESSION_EXTRAS_CONFIG', 'TOOLS_GATEWAY_CONFIG');
  const maxRunMs = env['MAX_RUN_MS'] ? parsePositiveMs('MAX_RUN_MS', env['MAX_RUN_MS']) : undefined;
  return {
    port,
    browserControlPort,
    stateDir: env['AGENT_SESSION_STATE_DIR'] || join(stateBase, 'my-pi', 'agent-session'),
    ...(model ? { model } : {}),
    ...(piDir ? { piDir } : {}),
    ...(identityEnabled ? { identityEnabled, databaseUrl } : {}),
    ...(identityOrigin !== undefined && identityOrigin !== '' ? { identityOrigin } : {}),
    ...(sessionExtrasEnabled ? { sessionExtrasEnabled } : {}),
    ...(maxRunMs !== undefined ? { maxRunMs } : {}),
    ...(sessionExtrasConfig ? { sessionExtrasConfig } : {}),
    ...(deprecations.length > 0 ? { deprecations } : {}),
    ...(env['CREDENTIAL_ENCRYPTION_KEY'] ? { credentialEncryptionKey: env['CREDENTIAL_ENCRYPTION_KEY'] } : {}),
  };
}

/**
 * Fail fast when identity is on but DATABASE_URL is missing (task 1.2). Kept separate from
 * loadConfig so programmatic callers that build a ServiceConfig directly are unaffected.
 */
export function validateIdentityConfig(config: ServiceConfig): void {
  if (config.identityEnabled && (config.databaseUrl === undefined || config.databaseUrl === '')) {
    throw new ConfigError(
      'IDENTITY_ENABLED=true requires DATABASE_URL (a Postgres connection string). '
      + 'For local development start the dev database with `docker compose -f docker-compose.dev.yml up -d` '
      + 'and set DATABASE_URL=postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity.',
    );
  }
}

export interface StartDeps {
  /** Replaces the real SDK-backed factory (tests). */
  readonly createFactory?: (options: AgentOptions) => Promise<SessionFactory>;
  readonly staticDir?: string;
  /** Replaces the default browser-control server definition; `[]` runs without browser tools. */
  readonly mcpServers?: readonly McpServerDefinition[];
  /** Maximum run time (tests shorten it). */
  readonly maxRunMs?: number;
  /** How long to wait for the browser tools to appear in a new conversation (tests shorten it). */
  readonly toolsTimeoutMs?: number;
  /** Called with human-readable startup lines. */
  readonly log?: (line: string) => void;
  /** Environment for signing secrets and service URLs named in the session extras config (default: the process environment). */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface RunningService {
  readonly url: string;
  readonly port: number;
  /** Every user's conversation host. */
  readonly registry: SessionRegistry;
  /** The implicit local user's host (identity off). With identity on, look the user up in `registry`. */
  readonly host: SessionHost;
  close(): Promise<void>;
}

/** Where the repository's browser-control MCP server lives. */
export const BROWSER_CONTROL_ENTRY = join(import.meta.dirname, '..', '..', 'connection-manager', 'mcp-stdio.js');

/** The browser-control server as the agent's MCP client starts it (design D3). */
/** True when something already listens on this loopback port (a diagnostic probe, never a decision). */
export function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createNetServer();
    probe.once('error', (err: NodeJS.ErrnoException) => resolve(err.code === 'EADDRINUSE'));
    probe.once('listening', () => probe.close(() => resolve(false)));
    probe.listen(port, '127.0.0.1');
  });
}

/**
 * Before the browser-control server is started for a conversation: if its port is taken (another
 * conversation's server, a standalone `pnpm dev:server`, a Pi session) the conversation runs
 * without browser tools, and says why.
 */
export function browserControlPreflight(config: ServiceConfig): NonNullable<AgentOptions['preflight']> {
  return async (server) => {
    if (server.name !== MCP_SERVER_NAME || !(await portInUse(config.browserControlPort))) return undefined;
    return {
      operator: `Browser tools not started: port ${config.browserControlPort} is already in use. Another browser-control or connection-manager process (for example another conversation, a standalone \`pnpm dev:server\`, or a Pi session using the browser tools) is probably running. Stop it, or set BROWSER_CONTROL_PORT to another port, then start a new chat.`,
      user: 'The browser tools are not available right now because another browser-control program is already running on this computer. Close it, then start a new chat. I can still chat in the meantime.',
    };
  };
}

export function browserControlServer(config: ServiceConfig): StdioMcpServerDefinition {
  return {
    name: MCP_SERVER_NAME,
    command: process.execPath,
    args: [BROWSER_CONTROL_ENTRY],
    env: {
      PORT: String(config.browserControlPort),
      // The service's own private location; never the default shared with other servers.
      PAIRING_CODE_FILE: join(config.stateDir, 'pairing-code'),
    },
  };
}

/** Identity wiring built at startup when IDENTITY_ENABLED=true (design D1/D3). */
interface IdentityWiring {
  readonly pool: pg.Pool;
  readonly adapter: PostgresDatabaseAdapter;
}

/**
 * Build the identity persistence backend and refuse to start when it cannot be reached.
 * No silent unauthenticated fallback: an open port without authentication under a
 * configuration that asked for identity would be a security footgun (design D2).
 */
async function connectIdentityDatabase(databaseUrl: string): Promise<IdentityWiring> {
  const pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: DATABASE_CHECK_TIMEOUT_MS });
  try {
    await pool.query('SELECT 1');
  } catch (err) {
    await pool.end().catch(() => {});
    throw new ConfigError(
      `IDENTITY_ENABLED=true but the identity database is not reachable: ${err instanceof Error ? err.message : String(err)}. `
      + 'Check DATABASE_URL and that the database is running (docker compose -f docker-compose.dev.yml up -d), '
      + 'then run `pnpm migrate:identity` if this is a fresh database.',
    );
  }
  return { pool, adapter: new PostgresDatabaseAdapter(pool) };
}

/** WebAuthn relying-party settings derived from the listen address (design D3). */
function webauthnOptions(config: ServiceConfig): { rpName: string; rpID: string; origin: string } {
  const origin = config.identityOrigin ?? `http://localhost:${config.port === 0 ? DEFAULT_PORT : config.port}`;
  let rpID = 'localhost';
  try {
    rpID = new URL(origin).hostname;
  } catch {
    // Keep the loopback default for anything unparseable; WebAuthn verification will fail loudly.
  }
  return { rpName: 'my-pi', rpID, origin };
}

/** Fails fast (before binding any port) when the model is not usable. */
export async function startService(config: ServiceConfig, deps: StartDeps = {}): Promise<RunningService> {
  const log = deps.log ?? (() => {});
  // Identity first: fail before creating state directories or spawning the agent when
  // the flag is on but the database cannot serve it.
  validateIdentityConfig(config);
  const identity = config.identityEnabled ? await connectIdentityDatabase(config.databaseUrl as string) : undefined;
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 });
  // A neutral, empty working directory: no project config can be discovered from it.
  const cwd = mkdtempSync(join(tmpdir(), 'agent-session-'));

  const mcpServers = deps.mcpServers ?? [browserControlServer(config)];

  // Session extras (off unless ENABLE_SESSION_EXTRAS=true): built per conversation.
  for (const note of config.deprecations ?? []) log(`Warning: ${note}`);
  const extrasConfig = resolveSessionExtrasConfigPath(config.sessionExtrasConfig);
  if (config.sessionExtrasEnabled && extrasConfig.warning) log(`Warning: ${extrasConfig.warning}`);
  let credentials: CredentialStore | undefined;
  if (config.sessionExtrasEnabled && identity && config.credentialEncryptionKey) {
    try {
      credentials = new PostgresCredentialStore(identity.pool, parseEncryptionKey(config.credentialEncryptionKey));
    } catch (err) {
      if (identity) await identity.pool.end().catch(() => {});
      rmSync(cwd, { recursive: true, force: true });
      throw err instanceof CredentialKeyError ? new ConfigError(err.message) : err;
    }
  }
  const extras = config.sessionExtrasEnabled
    ? (ctx: SessionContext) =>
        createSessionExtras({
          configPath: extrasConfig.path,
          ...(deps.env ? { env: deps.env } : {}),
          // The conversation's own owner and approval channel: each user's session is built for them.
          getUserId: () => ctx.userId,
          approvals: ctx.approvals,
          ...(credentials ? { credentials } : {}),
          onLoaded: (names) => log(names.length > 0 ? `Session extras: ${names.length} tool(s) available: ${names.join(', ')}` : 'Session extras: enabled, no tools are configured.'),
          onWarning: (message) => log(`Warning: ${message}`),
          onError: (message) => log(`Warning: ${message}. The extra tools are not available in this conversation.`),
        })()
    : undefined;

  let factory: SessionFactory;
  try {
    factory = await (deps.createFactory ?? ((o: AgentOptions) => createSessionFactory(o)))({
      cwd,
      stateDir: config.stateDir,
      systemPrompt: SYSTEM_PROMPT,
      mcpServers,
      toolsUnavailableNote: BROWSER_TOOLS_UNAVAILABLE_NOTE,
      preflight: browserControlPreflight(config),
      ...(extras ? { sessionExtras: extras } : {}),
      ...(deps.toolsTimeoutMs !== undefined ? { toolsTimeoutMs: deps.toolsTimeoutMs } : {}),
      onToolsUnavailable: (message) => log(`Warning: ${message}`),
      ...(config.model ? { model: config.model } : {}),
      ...(config.piDir ? { piDir: config.piDir } : {}),
    });
  } catch (err) {
    rmSync(cwd, { recursive: true, force: true });
    throw err;
  }

  // One conversation per user; a session (and its helper processes) starts at that user's first message.
  const registry = new SessionRegistry({
    factory,
    host: {
      ...(deps.maxRunMs !== undefined ? { maxRunMs: deps.maxRunMs } : config.maxRunMs !== undefined ? { maxRunMs: config.maxRunMs } : {}),
      onStartError: (err) => log(`Warning: could not start the conversation (${err instanceof Error ? err.message : String(err)}); it will be retried with the next message.`),
    },
  });
  let server: RunningServer;
  try {
    server = await startServer({
      hosts: registry,
      staticDir: deps.staticDir ?? DEFAULT_STATIC_DIR,
      port: config.port,
      ...(identity
        ? {
            auth: { enabled: true, adapter: identity.adapter },
            authRoutes: createAuthRoutes({ adapter: identity.adapter, ...webauthnOptions(config) }),
            onAudit: (entry: AuditEntry) => log(`audit ${entry.method} ${entry.path} user=${entry.userId ?? 'anonymous'} -> ${entry.statusCode}`),
            revokeSessions: (userId: string) => identity.adapter.revokeAllSessionsForUser(userId),
          }
        : {}),
    });
  } catch (err) {
    await registry.disposeAll();
    if (identity) await identity.pool.end().catch(() => {});
    rmSync(cwd, { recursive: true, force: true });
    throw err;
  }
  const modelName = (factory as { modelName?: string }).modelName;
  if (modelName) log(`Model: ${modelName}`);
  if (config.sessionExtrasEnabled && !credentials) log('Session extras: no credential store (needs identity and CREDENTIAL_ENCRYPTION_KEY); tools that need a credential will report it missing.');
  if (identity) log('Identity: enabled (passkey login required for protected endpoints)');
  log(`Chat page: ${server.url}`);
  log(`State directory: ${config.stateDir}`);
  let pairing: { stop(): void } | undefined;
  if (mcpServers.some((s) => s.name === MCP_SERVER_NAME)) {
    pairing = watchPairingCode(join(config.stateDir, 'pairing-code'), log);
    log(`The browser tools start with a conversation's first message; the extension pairing code will be shown here then (the extension connects to port ${config.browserControlPort}).`);
  }

  return {
    url: server.url,
    port: server.port,
    registry,
    get host() {
      return registry.getOrCreate(undefined);
    },
    close: async () => {
      pairing?.stop();
      await server.close();
      await registry.disposeAll();
      if (identity) await identity.pool.end().catch(() => {});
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
