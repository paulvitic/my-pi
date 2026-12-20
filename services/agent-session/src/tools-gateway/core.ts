import { emptyRegistry, type ToolRegistry } from './registry.ts';
import { ToolRouter, type RouterOptions, type ToolCallResult } from './router.ts';
import type { ToolRegistration } from './types.ts';

export interface GatewayCoreOptions {
  readonly registry?: ToolRegistry;
  /** See RouterOptions. */
  readonly router?: RouterOptions;
}

/**
 * The transport-independent gateway: a registry of tools and a router that runs them. The MCP
 * adapter (index.ts) and the Pi extension adapter (gateway-extension.ts) are thin layers over this.
 */
export interface GatewayCore {
  readonly registry: ToolRegistry;
  readonly tools: readonly ToolRegistration[];
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolCallResult>;
}

export function createGatewayCore(options: GatewayCoreOptions = {}): GatewayCore {
  const registry = options.registry ?? emptyRegistry();
  const router = new ToolRouter(registry, options.router);
  return {
    registry,
    tools: [...registry.values()],
    call: (name, args, signal) => router.call(name, args, signal),
  };
}
