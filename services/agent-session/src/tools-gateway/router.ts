import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MissingCredentialError } from './context.ts';
import type { ToolRegistry } from './registry.ts';
import type { ToolContext, ToolHandler, ToolRegistration } from './types.ts';

export interface ToolCallResult {
  readonly isError: boolean;
  readonly text: string;
}

export interface RouterOptions {
  /** Directory that in-process handler paths are relative to (the config file's directory). */
  readonly baseDir?: string;
  /** Builds the call context for the session's user. Defaults to an anonymous, credential-less context. */
  readonly contextFor?: (tool: ToolRegistration) => ToolContext | Promise<ToolContext>;
}

/** Default time allowed for a standalone service to answer, per call. */
export const DEFAULT_HTTP_TIMEOUT_MS = 30_000;

const ANONYMOUS: ToolContext = { userId: null, credentials: {} };

/** Routes a tool call to its backend. */
export class ToolRouter {
  readonly #registry: ToolRegistry;
  readonly #baseDir: string;
  readonly #contextFor: NonNullable<RouterOptions['contextFor']>;
  readonly #handlers = new Map<string, Promise<ToolHandler>>();

  constructor(registry: ToolRegistry, options: RouterOptions = {}) {
    this.#registry = registry;
    this.#baseDir = options.baseDir ?? process.cwd();
    this.#contextFor = options.contextFor ?? (() => ANONYMOUS);
  }

  /** Resolves an in-process handler from `<file>#<export>`, caching the import. */
  resolveHandler(handlerRef: string): Promise<ToolHandler> {
    let handler = this.#handlers.get(handlerRef);
    if (!handler) {
      const at = handlerRef.lastIndexOf('#');
      const file = resolve(this.#baseDir, handlerRef.slice(0, at));
      const exportName = handlerRef.slice(at + 1);
      handler = import(pathToFileURL(file).href).then((mod: Record<string, unknown>) => {
        const fn = mod[exportName];
        if (typeof fn !== 'function') throw new Error(`handler ${handlerRef}: export "${exportName}" is not a function`);
        return fn as ToolHandler;
      });
      this.#handlers.set(handlerRef, handler);
      // A failed import is not cached, so fixing the file does not require a restart of the router.
      handler.catch(() => this.#handlers.delete(handlerRef));
    }
    return handler;
  }

  /**
   * Forwards the call to a standalone MCP service over Streamable HTTP. A connection is opened per
   * call: stateless, and a restarted backend is picked up by the next call. Every failure mode comes
   * back as a structured error result; nothing here can hang past `timeoutMs`.
   */
  async #callHttp(tool: ToolRegistration, url: string, timeoutMs: number, args: Record<string, unknown>, context: ToolContext): Promise<ToolCallResult> {
    const client = new Client({ name: 'agent-tools-gateway', version: '0.1.0' });
    const signal = AbortSignal.timeout(timeoutMs);
    const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: this.#headersFor(tool, context) } });
    try {
      await client.connect(transport, { signal, timeout: timeoutMs });
      const res = await client.callTool({ name: tool.name, arguments: args }, undefined, { signal, timeout: timeoutMs });
      const text = (Array.isArray(res.content) ? res.content : [])
        .map((part: { type: string; text?: string }) => (part.type === 'text' ? part.text ?? '' : `[${part.type} content omitted]`))
        .join('\n');
      return res.isError ? { isError: true, text: `Tool ${tool.name} reported an error: ${text}` } : { isError: false, text };
    } catch (err) {
      return { isError: true, text: describeHttpFailure(tool.name, url, timeoutMs, err) };
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  /** Request headers for a backend call: the user's credential for the tool, as a bearer token. */
  #headersFor(tool: ToolRegistration, context: ToolContext): Record<string, string> {
    const value = tool.credentialType !== undefined ? context.credentials[tool.credentialType] : undefined;
    return value !== undefined ? { Authorization: `Bearer ${value}` } : {};
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
    const tool = this.#registry.get(name);
    if (!tool) return { isError: true, text: `Unknown tool: ${name}` };
    try {
      if (tool.backend.type === 'in-process') {
        const handler = await this.resolveHandler(tool.backend.handler);
        const result = await handler(args, await this.#contextFor(tool));
        return { isError: false, text: typeof result === 'string' ? result : result.text };
      }
      return await this.#callHttp(tool, tool.backend.url, tool.backend.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS, args, await this.#contextFor(tool));
    } catch (err) {
      if (err instanceof MissingCredentialError) return { isError: true, text: err.message };
      return { isError: true, text: `Tool ${name} failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
}

function describeHttpFailure(name: string, url: string, timeoutMs: number, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { cause?: { code?: string } } | undefined)?.cause?.code;
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError' || /timed? ?out/i.test(message))) {
    return `Tool ${name} timed out after ${timeoutMs / 1000}s: the backend service did not answer.`;
  }
  if (code === 'ECONNREFUSED' || /ECONNREFUSED|fetch failed/i.test(message)) {
    return `Tool ${name} is unavailable: the backend service at ${new URL(url).host} refused the connection.`;
  }
  return `Tool ${name} failed in the backend service: ${message}`;
}
