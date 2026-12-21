/**
 * Per-conversation session extras (design D0/D1). There is no separate process
 * or proxy: in-process tools are registered with Pi, remote services are handed to Pi's own MCP
 * client, and one `tool_call` hook asks for approval before any gated tool runs.
 *
 * `createSessionExtras` is called by the agent session for every conversation, so the
 * configuration is re-read when a new conversation starts.
 */
import { dirname, resolve } from 'node:path';
import { mintToken, TokenError } from '@my-pi/service-token';
import type { HttpMcpServerDefinition, SessionExtras } from '../agent.ts';
import type { ApprovalBroker } from './approval-broker.ts';
import { createApprovalHook, type GateInfo } from './approval-hook.ts';
import { createContextFor } from './context.ts';
import type { CredentialStore } from './credential-store.ts';
import { findUnreachableServices, httpProbe, loadSessionExtrasConfig, RegistryConfigError, type SessionExtrasConfig } from './registry.ts';
import { ToolRunner } from './runner.ts';
import { DEFAULT_IDENTITY_TOKEN_TTL_MS, DEFAULT_SERVICE_TIMEOUT_MS, type ServiceRegistration } from './types.ts';

/** In-process tools are named `local__<tool>`. */
export const LOCAL_TOOL_PREFIX = 'local__';

/** Pi names MCP tools `mcp__<server>__<tool>`, replacing every character other than letters, digits and `_`. */
const piSafe = (s: string): string => s.replace(/[^A-Za-z0-9_]/g, '_');
export const serviceToolPrefix = (service: string): string => `mcp__${piSafe(service)}__`;

/** The slice of Pi's extension API used here (structural, so tests can stub it). */
export interface ExtensionApiLike {
  registerTool(definition: {
    name: string;
    label: string;
    description: string;
    parameters: unknown;
    execute(toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<{ content: Array<{ type: 'text'; text: string }>; details?: unknown }>;
  }): void;
  on(event: 'tool_call', handler: (event: { toolName: string; input?: Record<string, unknown> }, ctx?: { signal?: AbortSignal | undefined }) => unknown): void;
  on(event: 'tool_result', handler: (event: { toolName: string; isError?: boolean; content?: ReadonlyArray<{ type: string; text?: string }> }) => unknown): void;
}

export interface SessionExtrasOptions {
  /** Path of session-extras.config.yaml. */
  readonly configPath: string;
  /** The session owner, read when a tool is called or a session is built; null when identity is off. */
  readonly getUserId: () => string | null;
  readonly credentials?: CredentialStore;
  readonly approvals?: ApprovalBroker;
  /** Called with the tool names the agent sees, when a conversation load session extras. */
  readonly onLoaded?: (toolNames: readonly string[]) => void;
  /** Called with notices that stop nothing (an unreachable service, a service left out). */
  readonly onWarning?: (message: string) => void;
  /** Called when the configuration is unusable; no extra tool is added then. */
  readonly onError?: (message: string) => void;
  /** Replaces the reachability probe (tests). */
  readonly probe?: (url: string) => Promise<boolean>;
  /** Environment holding signing secrets and service URLs named in the configuration (default: the process environment). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Replaces the clock used to mint identity tokens (tests). */
  readonly now?: () => Date;
}

/** What the agent is told when a service rejects the conversation's identity token (it expired). */
export const IDENTITY_EXPIRED_MESSAGE = 'This service is not available any more in this conversation because its access has expired. Tell the user to start a new chat to use it again; do not retry.';

/** Does a failed MCP tool result look like the service rejecting our token (HTTP 401)? */
export function looksLikeRejectedToken(text: string): boolean {
  // Pi's MCP client words a 401 as "MCP server requires authentication".
  return /\b401\b|unauthori[sz]ed|requires authentication/i.test(text);
}

/** The gate lookup: in-process tools by declared classification; service tools gated unless read-only. */
function buildGate(config: SessionExtrasConfig): (name: string) => GateInfo | undefined {
  return (agentName) => {
    if (agentName.startsWith(LOCAL_TOOL_PREFIX)) {
      const tool = config.tools.get(agentName.slice(LOCAL_TOOL_PREFIX.length));
      return tool?.classification === 'mutation-gated' ? { label: tool.name, ...(tool.approval ? { approval: tool.approval } : {}) } : undefined;
    }
    for (const service of config.services) {
      const prefix = serviceToolPrefix(service.name);
      if (!agentName.startsWith(prefix)) continue;
      const rest = agentName.slice(prefix.length);
      const readOnly = service.readOnlyTools.some((t) => piSafe(t) === rest);
      if (readOnly) return undefined;
      const approvalKey = Object.keys(service.approvals).find((t) => piSafe(t) === rest);
      return { label: `${service.name}: ${rest}`, ...(approvalKey ? { approval: service.approvals[approvalKey]! } : {}) };
    }
    return undefined;
  };
}

async function serviceServer(service: ServiceRegistration, options: SessionExtrasOptions): Promise<HttpMcpServerDefinition | string> {
  const timeoutSeconds = (service.timeoutMs ?? DEFAULT_SERVICE_TIMEOUT_MS) / 1000;
  if (service.identityToken !== undefined) {
    const userId = options.getUserId();
    if (userId === null) return `service "${service.name}" needs to know who is signed in, but no user is signed in when this conversation starts`;
    const secret = (options.env ?? process.env)[service.identityToken.secretEnv];
    if (secret === undefined || secret === '') return `service "${service.name}" needs ${service.identityToken.secretEnv} to be set`;
    try {
      const token = await mintToken({
        secret, sub: userId, aud: service.identityToken.audience,
        ttlSeconds: (service.identityToken.ttlMs ?? DEFAULT_IDENTITY_TOKEN_TTL_MS) / 1000,
        ...(options.now ? { now: options.now() } : {}),
      });
      return { name: service.name, url: service.url, timeoutSeconds, headers: { Authorization: `Bearer ${token}` } };
    } catch (err) {
      return `service "${service.name}" cannot get an identity token (${err instanceof TokenError ? err.message : String(err)})`;
    }
  }
  if (service.credentialType === undefined) return { name: service.name, url: service.url, timeoutSeconds };
  const userId = options.getUserId();
  if (userId === null) return `service "${service.name}" needs a ${service.credentialType} credential but no user is signed in when this conversation starts`;
  const credential = options.credentials ? await options.credentials.getCredential(userId, service.credentialType) : null;
  if (credential === null) return `service "${service.name}" needs a ${service.credentialType} credential that the owner has not connected`;
  return { name: service.name, url: service.url, timeoutSeconds, headers: { Authorization: `Bearer ${credential}` } };
}

export function createSessionExtras(options: SessionExtrasOptions): () => Promise<SessionExtras> {
  return async () => {
    let config: SessionExtrasConfig;
    try {
      config = loadSessionExtrasConfig(options.configPath, options.env ?? process.env);
    } catch (err) {
      options.onError?.(err instanceof RegistryConfigError ? err.message : `session extras could not load: ${err instanceof Error ? err.message : String(err)}`);
      return {};
    }

    const runner = new ToolRunner(config.tools, {
      baseDir: dirname(resolve(options.configPath)),
      contextFor: createContextFor({ getUserId: options.getUserId, ...(options.credentials ? { credentials: options.credentials } : {}) }),
    });
    const names: string[] = [];
    const patterns: string[] = [];

    const extension = (pi: ExtensionApiLike): void => {
      for (const tool of config.tools.values()) {
        pi.registerTool({
          name: `${LOCAL_TOOL_PREFIX}${tool.name}`,
          label: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
          async execute(_id, params) {
            const result = await runner.call(tool.name, params);
            // Pi reports a thrown error to the model as a failed tool result.
            if (result.isError) throw new Error(result.text);
            return { content: [{ type: 'text', text: result.text }] };
          },
        });
      }
      pi.on('tool_call', createApprovalHook({ gate: buildGate(config), ...(options.approvals ? { approvals: options.approvals } : {}) }));
      // A service that rejects the conversation's identity token (it expired) is reported plainly, not as a raw HTTP error.
      const tokenPrefixes = config.services.filter((s) => s.identityToken !== undefined).map((s) => serviceToolPrefix(s.name));
      if (tokenPrefixes.length > 0) {
        pi.on('tool_result', (event) => {
          if (event.isError !== true || !tokenPrefixes.some((p) => event.toolName.startsWith(p))) return undefined;
          const text = (event.content ?? []).map((c) => c.text ?? '').join(' ');
          return looksLikeRejectedToken(text) ? { content: [{ type: 'text', text: IDENTITY_EXPIRED_MESSAGE }] } : undefined;
        });
      }
    };

    if (config.tools.size > 0) {
      patterns.push(`${LOCAL_TOOL_PREFIX}*`);
      for (const t of config.tools.keys()) names.push(`${LOCAL_TOOL_PREFIX}${t}`);
    }
    const servers: HttpMcpServerDefinition[] = [];
    for (const service of config.services) {
      const result = await serviceServer(service, options);
      if (typeof result === 'string') {
        options.onWarning?.(`Session extras: ${result}; it is left out of this conversation.`);
        continue;
      }
      servers.push(result);
      patterns.push(`${serviceToolPrefix(service.name)}*`);
      names.push(`${serviceToolPrefix(service.name)}*`);
    }
    options.onLoaded?.(names);

    if (options.onWarning && servers.length > 0) {
      const warn = options.onWarning;
      void findUnreachableServices(config.services.filter((s) => servers.some((v) => v.name === s.name)), options.probe ?? httpProbe).then(
        (down) => { if (down.length > 0) warn(`Session extras: the service is not reachable for: ${down.join(', ')}.`); },
        () => undefined,
      );
    }
    // The hook also gates remote tools, so it is installed whenever anything is configured.
    const needsExtension = config.tools.size > 0 || servers.length > 0;
    return {
      ...(needsExtension ? { extensionFactories: [extension as unknown as (pi: never) => void] } : {}),
      ...(servers.length > 0 ? { mcpServers: servers } : {}),
      toolPatterns: patterns,
    };
  };
}
