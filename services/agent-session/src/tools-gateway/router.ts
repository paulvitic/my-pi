import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ApprovalBroker } from './approval-broker.ts';
import { MissingCredentialError } from './context.ts';
import type { ToolRegistry } from './registry.ts';
import type { ToolContext, ToolHandler, ToolRegistration } from './types.ts';

export interface ToolCallResult {
  readonly isError: boolean;
  readonly text: string;
}

export interface RouterOptions {
  /** Where mutation-gated tools ask for approval. Without it they are refused (fail closed). */
  readonly approvals?: ApprovalBroker;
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
  readonly #approvals: ApprovalBroker | undefined;
  readonly #handlers = new Map<string, Promise<ToolHandler>>();

  constructor(registry: ToolRegistry, options: RouterOptions = {}) {
    this.#registry = registry;
    this.#approvals = options.approvals;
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

  async call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolCallResult> {
    const tool = this.#registry.get(name);
    if (!tool) return { isError: true, text: `Unknown tool: ${name}` };
    try {
      // Resolve the user and credential first: no point asking for approval of a call that cannot run.
      const context = await this.#contextFor(tool);
      if (tool.classification === 'mutation-gated') {
        const refused = await this.#askApproval(tool, args, signal);
        if (refused) return refused;
      }
      if (tool.backend.type === 'in-process') {
        const handler = await this.resolveHandler(tool.backend.handler);
        const result = await handler(args, context);
        return { isError: false, text: typeof result === 'string' ? result : result.text };
      }
      return await this.#callHttp(tool, tool.backend.url, tool.backend.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS, args, context);
    } catch (err) {
      if (err instanceof MissingCredentialError) return { isError: true, text: err.message };
      return { isError: true, text: `Tool ${name} failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  /** Returns a refusal result when the action must not run, or undefined once it is approved. */
  async #askApproval(tool: ToolRegistration, args: Record<string, unknown>, signal: AbortSignal | undefined): Promise<ToolCallResult | undefined> {
    if (!this.#approvals) {
      return { isError: true, text: `Tool ${tool.name} changes something and needs the user's approval, but approvals are not available, so it was not run.` };
    }
    const outcome = await this.#approvals.request({
      tool: tool.name,
      description: renderApprovalDescription(tool, args),
      ...(tool.approval?.hint !== undefined ? { hint: tool.approval.hint } : {}),
      ...(tool.approval?.timeoutMs !== undefined ? { timeoutMs: tool.approval.timeoutMs } : {}),
    }, signal);
    switch (outcome) {
      case 'approved':
        return undefined;
      case 'rejected':
        return { isError: true, text: `The user rejected this action (${tool.name}), so it was not done. Do not try it again; ask what they would like instead.` };
      case 'timeout':
        return { isError: true, text: `The user did not decide in time, so ${tool.name} was not done. Do not retry unless the user asks.` };
      case 'cancelled':
        return { isError: true, text: `The request was cancelled, so ${tool.name} was not done.` };
    }
  }
}

const MAX_ARG_CHARS = 200;

/** Human-readable description of what is about to happen: the tool's template, or a plain default. */
export function renderApprovalDescription(tool: ToolRegistration, args: Record<string, unknown>): string {
  const show = (v: unknown): string => {
    const text = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
    return text.length > MAX_ARG_CHARS ? `${text.slice(0, MAX_ARG_CHARS)}…` : text;
  };
  const template = tool.approval?.description;
  if (template !== undefined) return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in args ? show(args[key]) : m));
  const summary = Object.entries(args).map(([k, v]) => `${k}: ${show(v)}`).join(', ');
  return summary === '' ? `Run ${tool.name}` : `Run ${tool.name} (${summary})`;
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
