import type { ToolRegistry } from './registry.ts';

export interface ToolCallResult {
  readonly isError: boolean;
  readonly text: string;
}

/** Routes a tool call to its backend. Backends are added in later tasks. */
export class ToolRouter {
  readonly #registry: ToolRegistry;

  constructor(registry: ToolRegistry) {
    this.#registry = registry;
  }

  async call(name: string, _args: Record<string, unknown>): Promise<ToolCallResult> {
    if (!this.#registry.has(name)) return { isError: true, text: `Unknown tool: ${name}` };
    return { isError: true, text: `Tool ${name} has no backend yet` };
  }
}
