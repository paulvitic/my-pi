/**
 * Pi extension adapter for the tools gateway (design D1). The agent session passes the function
 * from `createGatewayExtension` in `extensionFactories`; Pi runs it once for every conversation,
 * so the configuration is re-read when a new conversation starts and the extension closes over
 * that conversation's user, credentials and approvals.
 */
import { dirname, resolve } from 'node:path';
import type { ApprovalBroker } from './approval-broker.ts';
import { createContextFor } from './context.ts';
import { createGatewayCore } from './core.ts';
import type { CredentialStore } from './credential-store.ts';
import { findUnreachableServices, httpProbe, loadRegistry, RegistryConfigError } from './registry.ts';

/** Gateway tools are named `gateway__<tool>`; this pattern admits them in the session's allowlist. */
export const GATEWAY_TOOL_PREFIX = 'gateway__';
export const GATEWAY_TOOLS_PATTERN = `${GATEWAY_TOOL_PREFIX}*`;

/** The slice of Pi's extension API this adapter uses (structural, so tests can stub it). */
export interface ExtensionApiLike {
  registerTool(definition: {
    name: string;
    label: string;
    description: string;
    parameters: unknown;
    execute(toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<{ content: Array<{ type: 'text'; text: string }>; details?: unknown }>;
  }): void;
}

export interface GatewayExtensionOptions {
  /** Path of tools-gateway.config.yaml. */
  readonly configPath: string;
  /** The session owner, read when a tool is called; null when identity is off. */
  readonly getUserId: () => string | null;
  readonly credentials?: CredentialStore;
  readonly approvals?: ApprovalBroker;
  /** Called with the registered tool names (as the agent sees them) when a conversation loads the gateway. */
  readonly onLoaded?: (toolNames: readonly string[]) => void;
  /** Called with a notice that does not stop anything, such as a standalone backend that cannot be reached right now. */
  readonly onWarning?: (message: string) => void;
  /** Replaces the reachability probe (tests). */
  readonly probe?: (url: string) => Promise<boolean>;
  /** Called when the configuration is unusable; no gateway tool is registered then. */
  readonly onError?: (message: string) => void;
}

export function createGatewayExtension(options: GatewayExtensionOptions): (pi: ExtensionApiLike) => void {
  return (pi) => {
    let core;
    try {
      const registry = loadRegistry(options.configPath);
      core = createGatewayCore({
        registry,
        router: {
          baseDir: dirname(resolve(options.configPath)),
          contextFor: createContextFor({ getUserId: options.getUserId, ...(options.credentials ? { credentials: options.credentials } : {}) }),
          ...(options.approvals ? { approvals: options.approvals } : {}),
        },
      });
    } catch (err) {
      const message = err instanceof RegistryConfigError ? err.message : `tools gateway could not load: ${err instanceof Error ? err.message : String(err)}`;
      options.onError?.(message);
      return;
    }
    const names: string[] = [];
    for (const tool of core.tools) {
      const agentName = `${GATEWAY_TOOL_PREFIX}${tool.name}`;
      names.push(agentName);
      pi.registerTool({
        name: agentName,
        label: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        async execute(_toolCallId, params, signal) {
          const result = await core.call(tool.name, params, signal);
          // Pi reports a thrown error to the model as a failed tool result.
          if (result.isError) throw new Error(result.text);
          return { content: [{ type: 'text', text: result.text }] };
        },
      });
    }
    options.onLoaded?.(names);
    // Diagnostic only: a backend that is down does not stop the gateway; calls to it return an error.
    if (options.onWarning) {
      const warn = options.onWarning;
      void findUnreachableServices(core.registry, options.probe ?? httpProbe).then(
        (down) => { if (down.length > 0) warn(`Tools gateway: the backend service is not reachable for: ${down.join(', ')}.`); },
        () => undefined,
      );
    }
  };
}
