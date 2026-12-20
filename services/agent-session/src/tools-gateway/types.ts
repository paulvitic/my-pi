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

/** How a mutation-gated tool is presented to the user for approval. */
export interface ApprovalMetadata {
  /** Template for the description; `{param}` is replaced by that argument's value. */
  readonly description?: string;
  /** A short note shown under the description, for example what cannot be undone. */
  readonly hint?: string;
  /** How long to wait for a decision before treating it as a rejection. Default 5 minutes. */
  readonly timeoutMs?: number;
}

/** Default time the user has to decide on a proposal. */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60_000;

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
  /** Presentation and timeout of the approval request. Only for `mutation-gated` tools. */
  readonly approval?: ApprovalMetadata;
}

/** Who a tool call is for and what the gateway resolved on their behalf. */
export interface ToolContext {
  /** The authenticated user of the session, or null when identity is off. Set by the gateway, never by the agent. */
  readonly userId: string | null;
  /** Credentials the gateway resolved for this user, by type. Present only for the tool's `credentialType`. */
  readonly credentials: Readonly<Partial<Record<CredentialType, string>>>;
}

/** What an in-process tool returns. */
export type ToolHandlerResult = string | { readonly text: string; readonly [key: string]: unknown };

/**
 * Contract for in-process tool handlers (`<file>#<export>` in the config).
 *  - `params` are the agent's arguments, validated only against the tool's inputSchema by the caller;
 *    handlers must still treat them as untrusted input.
 *  - `context` carries the user and credentials; handlers never read identity from `params`.
 *  - Return a string, or an object with `text`. Throw to report a failure: the gateway turns it into
 *    an error result for the agent and never crashes.
 */
export type ToolHandler = (params: Record<string, unknown>, context: ToolContext) => Promise<ToolHandlerResult>;
