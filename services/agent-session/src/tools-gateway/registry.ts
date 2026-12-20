import type { ToolRegistration } from './types.ts';

/** Tools the gateway serves, by name. Populated from configuration (see loadRegistry). */
export type ToolRegistry = ReadonlyMap<string, ToolRegistration>;

export function emptyRegistry(): ToolRegistry {
  return new Map();
}
