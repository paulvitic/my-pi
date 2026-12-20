import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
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

  async call(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
    const tool = this.#registry.get(name);
    if (!tool) return { isError: true, text: `Unknown tool: ${name}` };
    try {
      if (tool.backend.type === 'in-process') {
        const handler = await this.resolveHandler(tool.backend.handler);
        const result = await handler(args, await this.#contextFor(tool));
        return { isError: false, text: typeof result === 'string' ? result : result.text };
      }
      return { isError: true, text: `Tool ${name} has no backend yet` };
    } catch (err) {
      return { isError: true, text: `Tool ${name} failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
}
