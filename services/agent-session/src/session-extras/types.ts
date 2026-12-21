/**
 * Types for the agent session extras (see openspec change define-agent-tools-gateway).
 *
 * Two kinds of tool, one set of rules: in-process tools (a handler function run by the service)
 * and remote services (MCP servers reached by Pi's own MCP client). Both are classified read-only
 * or mutation-gated; gated calls wait for the owner's approval in the chat page.
 */

/** Read-only tools run immediately; mutation-gated tools need the user's approval first. */
export type ToolClassification = 'read-only' | 'mutation-gated';

/** Kinds of per-user credential a tool may need. Stored per (userId, type). */
export const CREDENTIAL_TYPES = ['google_oauth', 'github_pat'] as const;
export type CredentialType = (typeof CREDENTIAL_TYPES)[number];

/** How a mutation-gated tool is presented to the user for approval. */
export interface ApprovalMetadata {
  /** Template for the description; `{param}` is replaced by that argument's value. */
  readonly description?: string;
  /** A short note shown under the description, for example what cannot be undone. */
  readonly hint?: string;
  /**
   * Longer text shown under the description, such as the full content about to be saved. A template like
   * `description`, but values are not shortened (the whole text is what the owner approves).
   */
  readonly details?: string;
  /** How long to wait for a decision before treating it as a rejection. Default 5 minutes. */
  readonly timeoutMs?: number;
}

/** Default time the user has to decide on a proposal. */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60_000;

/** An in-process tool as declared in the session-extras configuration. */
export interface ToolRegistration {
  readonly name: string;
  readonly description: string;
  /** JSON Schema for the tool's arguments. */
  readonly inputSchema: { readonly type: 'object'; readonly [key: string]: unknown };
  readonly classification: ToolClassification;
  /** `<file>#<export>`, relative to the config file; an async function (params, context) => string | { text }. */
  readonly handler: string;
  /** Credential session extras inject for the current user; never supplied by the agent. */
  readonly credentialType?: CredentialType;
  /** Presentation and timeout of the approval request. Only for `mutation-gated` tools. */
  readonly approval?: ApprovalMetadata;
}

/** A remote MCP service as declared in the configuration; Pi's MCP client reaches it over Streamable HTTP. */
export interface ServiceRegistration {
  /** lower_snake_case; its tools are named `mcp__<name>__<tool>`. */
  readonly name: string;
  readonly url: string;
  /** Request timeout. Default 30 s. */
  readonly timeoutMs?: number;
  /** The owner's credential of this type is sent as a bearer token. */
  readonly credentialType?: CredentialType;
  /** The owner's identity, as a signed token sent as a bearer token. Not combined with `credentialType`. */
  readonly identityToken?: IdentityTokenSettings;
  /** Tools that need no approval. Every other tool of the service is mutation-gated. */
  readonly readOnlyTools: readonly string[];
  /** Approval wording and timeout per tool name. */
  readonly approvals: Readonly<Record<string, ApprovalMetadata>>;
}

export const DEFAULT_SERVICE_TIMEOUT_MS = 30_000;

/**
 * The service is told who the conversation's owner is by a signed, short-lived token (instead of a stored
 * credential). The signing secret is read from the environment variable `secretEnv`, never from the file.
 */
export interface IdentityTokenSettings {
  /** The service the token is addressed to. */
  readonly audience: string;
  /** Name of the environment variable holding the signing secret (at least 32 bytes). */
  readonly secretEnv: string;
  /** Lifetime of the token; it lasts for the conversation. Default 8 hours. */
  readonly ttlMs?: number;
}

export const DEFAULT_IDENTITY_TOKEN_TTL_MS = 8 * 60 * 60_000;

/** Who a tool call is for and what session extras resolved on their behalf. */
export interface ToolContext {
  /** The authenticated user of the session, or null when identity is off. Set by session extras, never by the agent. */
  readonly userId: string | null;
  /** Credentials session extras resolved for this user, by type. Present only for the tool's `credentialType`. */
  readonly credentials: Readonly<Partial<Record<CredentialType, string>>>;
}

/** What an in-process tool returns. */
export type ToolHandlerResult = string | { readonly text: string; readonly [key: string]: unknown };

/**
 * Contract for in-process tool handlers (`<file>#<export>` in the config).
 *  - `params` are the agent's arguments, validated only against the tool's inputSchema by the caller;
 *    handlers must still treat them as untrusted input.
 *  - `context` carries the user and credentials; handlers never read identity from `params`.
 *  - Return a string, or an object with `text`. Throw to report a failure: session extras turn it into
 *    an error result for the agent and never crashes.
 */
export type ToolHandler = (params: Record<string, unknown>, context: ToolContext) => Promise<ToolHandlerResult>;
