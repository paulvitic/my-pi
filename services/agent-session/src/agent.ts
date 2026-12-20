/**
 * The only module that uses the Pi SDK.
 *
 * Builds an isolated, restricted agent session (design D2/D3):
 *  - none of the host user's Pi extensions, skills, prompt templates, context files or themes
 *  - a service-defined system prompt
 *  - an in-memory conversation
 *  - only the browser-control MCP tools; no shell, file read/write/edit tools
 *  - the model already configured for Pi (or one the operator names), taken from the host's
 *    model definitions; the host's stored credentials are never read
 *
 * The SDK is injected so unit tests can stub it.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApprovalBroker } from './session-extras/approval-broker.ts';
import type { ToolsStatus, AgentSessionLike, SessionContext } from './types.ts';

export const MCP_SERVER_NAME = 'browser-control';
/**
 * Pi names MCP tools `mcp__<server>__<tool>` with hyphens turned into underscores
 * (for example `mcp__browser_control__read_page`). The allowlist uses that form.
 */
export const BROWSER_TOOLS_PATTERN = `mcp__${MCP_SERVER_NAME.replaceAll('-', '_')}__*`;

/** Thrown for problems the operator can fix by configuration (no usable model, bad model name). */
export class AgentConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentConfigError';
  }
}

/** A local MCP server started as a child process (stdio). */
export interface StdioMcpServerDefinition {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

/** A remote MCP server reached over Streamable HTTP. `headers` may carry a bearer credential. */
export interface HttpMcpServerDefinition {
  readonly name: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Request timeout in seconds for this server (Pi's default is 60). */
  readonly timeoutSeconds?: number;
}

export type McpServerDefinition = StdioMcpServerDefinition | HttpMcpServerDefinition;

/** What a conversation's session gets beyond the browser tools (see AgentOptions.sessionExtras). */
export interface SessionExtras {
  readonly extensionFactories?: readonly ((pi: never) => void)[];
  readonly mcpServers?: readonly McpServerDefinition[];
  readonly toolPatterns?: readonly string[];
}

export interface AgentOptions {
  /** Working directory for the session; should be empty and neutral (no project config). */
  readonly cwd: string;
  /** Service-owned directory: credentials file, model cache, MCP log. Never the host's Pi directory. */
  readonly stateDir: string;
  /** Host Pi directory, read-only, for model definitions (models.json) and the default model (settings.json). */
  readonly piDir?: string;
  /** Optional `provider/model-id` overriding the host's default model. */
  readonly model?: string;
  readonly systemPrompt: string;
  /** MCP servers offered to the agent (design D3). */
  readonly mcpServers?: readonly McpServerDefinition[];
  /** How long to wait for the MCP tools to appear before reporting them unavailable. Default 10 s. */
  readonly toolsTimeoutMs?: number;
  /**
   * Extras for each conversation's session, resolved when that session is built: inline extensions
   * (Pi runs them for that conversation), more MCP servers, and tool-name patterns for the allowlist.
   * Used by the session extras; a failure here leaves the conversation without the extras.
   */
  readonly sessionExtras?: (ctx: SessionContext) => Promise<SessionExtras>;
  /**
   * Checked for each MCP server before it is started in a conversation. Returning a reason means the
   * server is not started (for example its port is taken): the conversation runs without it, at once,
   * and the reason is reported to the operator (`operator`) and the user (`user`).
   */
  readonly preflight?: (server: McpServerDefinition) => Promise<{ readonly operator: string; readonly user: string } | undefined>;
  /** Added to the agent's instructions for a conversation whose browser tools are not available. */
  readonly toolsUnavailableNote?: string;
  /** Called when the configured MCP tools did not become available (console reporting). */
  readonly onToolsUnavailable?: (message: string) => void;
}

export const TOOLS_UNAVAILABLE_WARNING =
  'The browser tools could not be started, so I can only chat right now and cannot use your browser. Ask whoever runs this service to check it.';

// --- the slice of the SDK this module uses (structural, so it can be stubbed) ---

type Options = Record<string, unknown>;
interface ModelLike {
  readonly provider: string;
  readonly id: string;
}
interface RuntimeLike {
  getModel(provider: string, id: string): ModelLike | undefined;
  getAllAvailable(): Promise<readonly ModelLike[]>;
}
export interface AgentSdk {
  getAgentDir(): string;
  ModelRuntime: { create(options: Options): Promise<RuntimeLike> };
  SettingsManager: { inMemory(settings?: Options): unknown };
  SessionManager: { inMemory(cwd?: string): unknown };
  DefaultResourceLoader: new (options: Options) => { reload(): Promise<void> };
  createMcpExtension(options?: Options): unknown;
  createAgentSession(options: Options): Promise<{ session: AgentSessionLike & SdkSessionExtras }>;
}

/** Methods of a real SDK session that the factory needs beyond `AgentSessionLike`. */
export interface SdkSessionExtras {
  /** Emits session_start, which makes the MCP extension connect its servers in the background. */
  bindExtensions(bindings: Options): Promise<void>;
  getActiveToolNames(): string[];
  /**
   * `dispose()` alone does not stop MCP servers: the extensions are told to shut down through
   * the runner (what Pi's own session replacement does), which closes their connections.
   */
  readonly extensionRunner: { emit(event: Options): Promise<unknown> };
}

export async function loadSdk(): Promise<AgentSdk> {
  const sdk: unknown = await import('@earendil-works/pi-coding-agent');
  return sdk as AgentSdk;
}

/** Reads the host's default model from its settings file without going through the SDK (read-only). */
function readHostDefaultModel(piDir: string): { provider?: string; id?: string } {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(piDir, 'settings.json'), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return {};
    const o = parsed as Record<string, unknown>;
    return {
      ...(typeof o['defaultProvider'] === 'string' ? { provider: o['defaultProvider'] } : {}),
      ...(typeof o['defaultModel'] === 'string' ? { id: o['defaultModel'] } : {}),
    };
  } catch {
    return {};
  }
}

const sameModel = (a: ModelLike, b: ModelLike): boolean => a.provider === b.provider && a.id === b.id;

async function resolveModel(
  runtime: RuntimeLike,
  options: AgentOptions,
  piDir: string,
): Promise<ModelLike> {
  const available = await runtime.getAllAvailable();
  const isAvailable = (m: ModelLike): boolean => available.some((a) => sameModel(a, m));

  if (options.model !== undefined) {
    const slash = options.model.indexOf('/');
    const provider = slash > 0 ? options.model.slice(0, slash) : '';
    const id = slash > 0 ? options.model.slice(slash + 1) : '';
    const model = provider && id ? runtime.getModel(provider, id) : undefined;
    if (!model) {
      throw new AgentConfigError(
        `Model "${options.model}" is not configured. Use the form provider/model-id, as shown by Pi's model list.`,
      );
    }
    if (!isAvailable(model)) {
      throw new AgentConfigError(
        `Model "${options.model}" is configured but not available (missing credentials, or its server is not reachable).`,
      );
    }
    return model;
  }

  const { provider: defaultProvider, id: defaultId } = readHostDefaultModel(piDir);
  if (defaultProvider && defaultId) {
    const model = runtime.getModel(defaultProvider, defaultId);
    if (!model || !isAvailable(model)) {
      throw new AgentConfigError(
        `Pi's default model "${defaultProvider}/${defaultId}" is not available (missing credentials, or its server is not reachable).`,
      );
    }
    return model;
  }

  const first = available[0];
  if (!first) {
    throw new AgentConfigError(
      'No usable model is configured for Pi. Configure a model (and make sure its server is reachable), or set AGENT_SESSION_MODEL.',
    );
  }
  return first;
}

/** True once at least one browser-control tool is active, false if none appears in time. */
async function waitForTools(session: SdkSessionExtras, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prefix = BROWSER_TOOLS_PATTERN.slice(0, -1);
    if (session.getActiveToolNames().some((n) => n.startsWith(prefix))) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Resolves the model once (failing fast with an `AgentConfigError`) and returns a factory
 * that creates a fresh isolated session per conversation.
 */
/** A session factory that also says which model it will use. */
export type AgentFactory = ((ctx?: SessionContext) => Promise<AgentSessionLike>) & { readonly modelName: string };

export async function createSessionFactory(options: AgentOptions, sdk?: AgentSdk): Promise<AgentFactory> {
  const api = sdk ?? (await loadSdk());
  const piDir = options.piDir ?? api.getAgentDir();
  const stateDir = options.stateDir;

  const runtime = await api.ModelRuntime.create({
    // Credentials and cache are the service's own; the host's auth.json is deliberately not used.
    authPath: join(stateDir, 'auth.json'),
    modelsStorePath: join(stateDir, 'models-store.json'),
    // Model definitions are read from the host so the agent uses the model already set up for Pi.
    modelsPath: join(piDir, 'models.json'),
  });
  const model = await resolveModel(runtime, options, piDir);

  const toServer = (s: McpServerDefinition) => ({
    name: s.name,
    config: {
      ...('url' in s
        ? { url: s.url, ...(s.headers ? { headers: { ...s.headers } } : {}), ...(s.timeoutSeconds !== undefined ? { timeout: s.timeoutSeconds } : {}) }
        : { command: s.command, args: [...s.args], ...(s.env ? { env: { ...s.env } } : {}) }),
      // "direct" declares the tools to the model; the default would hide them behind codemode.
      exposure: 'direct',
    },
    source: 'agent-session',
    scope: 'extension',
  });

  const factory = async (ctx: SessionContext = { userId: null, approvals: new ApprovalBroker() }): Promise<AgentSessionLike> => {
    let extras: SessionExtras = {};
    if (options.sessionExtras) {
      try {
        extras = await options.sessionExtras(ctx);
      } catch (err) {
        options.onToolsUnavailable?.(`Could not prepare the extra tools for this conversation: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // Browser tools: decide before starting anything whether the server can start at all.
    let preflightFailure: { operator: string; user: string } | undefined;
    const browserServers: McpServerDefinition[] = [];
    for (const server of options.mcpServers ?? []) {
      const reason = options.preflight ? await options.preflight(server) : undefined;
      if (reason) preflightFailure = reason;
      else browserServers.push(server);
    }
    const servers = [...browserServers, ...(extras.mcpServers ?? [])].map(toServer);
    /** Read by the session's own extension when a run starts: the note is added only when tools are down. */
    const state = { toolsDown: false };
    const toolsNote = options.toolsUnavailableNote;
    const noteExtension = (pi: { on(event: 'before_agent_start', h: (e: { systemPrompt: string }) => unknown): void }): void => {
      pi.on('before_agent_start', (event) => (state.toolsDown && toolsNote ? { systemPrompt: `${event.systemPrompt}\n\n${toolsNote}` } : undefined));
    };

    // Nothing is read from the host's saved settings except the default model (resolved above).
    const settingsManager = api.SettingsManager.inMemory({});
    const resourceLoader = new api.DefaultResourceLoader({
      cwd: options.cwd,
      agentDir: stateDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noContextFiles: true,
      noThemes: true,
      systemPrompt: options.systemPrompt,
      // The user's mcp.json is never read: the configuration is supplied inline.
      extensionFactories: [api.createMcpExtension({ loadConfig: () => ({ servers, errors: [] }) }), noteExtension, ...(extras.extensionFactories ?? [])],
    });
    await resourceLoader.reload();

    const { session } = await api.createAgentSession({
      cwd: options.cwd,
      agentDir: stateDir,
      modelRuntime: runtime,
      model,
      resourceLoader,
      settingsManager,
      sessionManager: api.SessionManager.inMemory(options.cwd),
      // Explicit allowlist: only the browser-control tools. Built-in shell/file tools are not on it.
      tools: [BROWSER_TOOLS_PATTERN, ...(extras.toolPatterns ?? [])],
    });
    // SDK sessions do not start extensions on their own; this connects the MCP servers.
    await session.bindExtensions({});

    let warning: string | undefined;
    let toolsStatus: ToolsStatus | undefined;
    if ((options.mcpServers ?? []).length > 0) {
      if (preflightFailure) {
        // Known up front (for example the port is taken): no waiting, say why.
        state.toolsDown = true;
        warning = preflightFailure.user;
        toolsStatus = { available: false, message: preflightFailure.user };
        options.onToolsUnavailable?.(preflightFailure.operator);
      } else {
        const ok = await waitForTools(session, options.toolsTimeoutMs ?? 10_000);
        if (ok) {
          toolsStatus = { available: true };
        } else {
          state.toolsDown = true;
          warning = TOOLS_UNAVAILABLE_WARNING;
          toolsStatus = { available: false, message: TOOLS_UNAVAILABLE_WARNING };
          options.onToolsUnavailable?.(
            'Browser tools did not become available (the browser-control server may have failed to start). Plain conversation still works.',
          );
        }
      }
    }

    // Expose only the narrow surface the service depends on.
    const adapter: AgentSessionLike = {
      prompt: (text) => session.prompt(text),
      abort: () => session.abort(),
      subscribe: (listener) => session.subscribe(listener),
      get messages() {
        return session.messages;
      },
      dispose: async () => {
        try {
          await session.abort();
          await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
        } catch {
          // Shutting down: carry on and release what we can.
        }
        session.dispose();
      },
      ...(warning ? { warning } : {}),
      ...(toolsStatus ? { toolsStatus } : {}),
    };
    return adapter;
  };
  return Object.assign(factory, { modelName: `${model.provider}/${model.id}` });
}
