import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MissingCredentialError } from './context.ts';
import type { ToolRegistry } from './registry.ts';
import type { ToolContext, ToolHandler, ToolRegistration } from './types.ts';

export interface ToolCallResult {
  readonly isError: boolean;
  readonly text: string;
}

export interface RunnerOptions {
  /** Directory that handler paths are relative to (the config file's directory). */
  readonly baseDir?: string;
  /** Builds the call context for the session's user. Defaults to an anonymous, credential-less context. */
  readonly contextFor?: (tool: ToolRegistration) => ToolContext | Promise<ToolContext>;
}

const ANONYMOUS: ToolContext = { userId: null, credentials: {} };

/**
 * Runs in-process tools. Approval is not decided here: the approval hook has already held a
 * mutation-gated call before it reaches `call`.
 */
export class ToolRunner {
  readonly #registry: ToolRegistry;
  readonly #baseDir: string;
  readonly #contextFor: NonNullable<RunnerOptions['contextFor']>;
  readonly #handlers = new Map<string, Promise<ToolHandler>>();

  constructor(registry: ToolRegistry, options: RunnerOptions = {}) {
    this.#registry = registry;
    this.#baseDir = options.baseDir ?? process.cwd();
    this.#contextFor = options.contextFor ?? (() => ANONYMOUS);
  }

  /** Resolves a handler from `<file>#<export>`, caching the import. */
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
      // A failed import is not cached.
      handler.catch(() => this.#handlers.delete(handlerRef));
    }
    return handler;
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
    const tool = this.#registry.get(name);
    if (!tool) return { isError: true, text: `Unknown tool: ${name}` };
    try {
      const context = await this.#contextFor(tool);
      const result = await (await this.resolveHandler(tool.handler))(args, context);
      return { isError: false, text: typeof result === 'string' ? result : result.text };
    } catch (err) {
      if (err instanceof MissingCredentialError) return { isError: true, text: err.message };
      return { isError: true, text: `Tool ${name} failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
}
