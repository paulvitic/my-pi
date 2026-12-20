/**
 * Types for the agent tools gateway (see openspec change define-agent-tools-gateway).
 *
 * A tool is registered once, with a classification and a backend. The gateway exposes every
 * registered tool to the agent as one MCP server and routes each call to its backend.
 */

/** Read-only tools run immediately; mutation-gated tools need the user's approval first. */
export type ToolClassification = 'read-only' | 'mutation-gated';

/** Kinds of per-user credential a tool may need. Stored per (userId, type). */
export const CREDENTIAL_TYPES = ['google_oauth', 'github_pat'] as const;
export type CredentialType = (typeof CREDENTIAL_TYPES)[number];

/** Where a tool call is executed. */
export type ToolBackend =
  | { readonly type: 'in-process'; readonly handler: string }
  | { readonly type: 'http-service'; readonly url: string; readonly timeoutMs?: number };

/** One tool as declared in the gateway configuration. */
export interface ToolRegistration {
  readonly name: string;
  readonly description: string;
  /** JSON Schema for the tool's arguments. */
  readonly inputSchema: { readonly type: 'object'; readonly [key: string]: unknown };
  readonly classification: ToolClassification;
  readonly backend: ToolBackend;
  /** Credential the gateway injects for the current user; never supplied by the agent. */
  readonly credentialType?: CredentialType;
}
