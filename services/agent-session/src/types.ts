/**
 * Shared types for the agent session service.
 *
 * `AgentSessionLike` is the narrow, structural view of a Pi SDK session that the rest of
 * the service depends on. Only `agent.ts` talks to the real SDK; everything else (and every
 * test) works against these interfaces, so no model or network is needed.
 */

import type { ApprovalBroker } from './session-extras/approval-broker.ts';

/** A listener receives raw SDK session events; the host narrows what it needs. */
export type RawSessionEvent = { readonly type: string } & Readonly<Record<string, unknown>>;

/** Whether the browser tools came up for a conversation, and, if not, why in plain words. */
export interface ToolsStatus {
  readonly available: boolean;
  /** For the user: shown on the chat page when `available` is false. */
  readonly message?: string;
}

export interface AgentSessionLike {
  /** Resolves when the run finishes (including automatic retries). */
  prompt(text: string): Promise<void>;
  /** Stops the active run and waits for the session to become idle. */
  abort(): Promise<void>;
  subscribe(listener: (event: RawSessionEvent) => void): () => void;
  /** Conversation messages (user, assistant, tool results). */
  readonly messages: readonly unknown[];
  /** Releases the session, including any helper processes it started; resolves when they are gone. */
  dispose(): void | Promise<void>;
  /** Set when the session works but is degraded (for example the browser tools did not start). */
  readonly warning?: string;
  /** Set when browser tools are configured: whether they started. Absent when there are none. */
  readonly toolsStatus?: ToolsStatus;
}

/** Who a session is for, and the approval channel of that user's conversation. */
export interface SessionContext {
  /** The conversation owner, or null when identity is off. */
  readonly userId: string | null;
  readonly approvals: ApprovalBroker;
}

/** Creates a fresh session, i.e. a fresh conversation, for the owner in `ctx`. */
export type SessionFactory = (ctx: SessionContext) => Promise<AgentSessionLike>;

/** The small, stable set of events the service exposes (design D4). */
export type ServiceEvent =
  | { readonly type: 'run-start' }
  | { readonly type: 'text-delta'; readonly delta: string }
  | { readonly type: 'tool-start'; readonly id: string; readonly name: string; readonly approval: boolean }
  | { readonly type: 'tool-end'; readonly id: string; readonly name: string; readonly ok: boolean }
  | { readonly type: 'run-end'; readonly aborted: boolean }
  | { readonly type: 'error'; readonly message: string }
  /** Whether the browser tools are available in the current conversation (sent when it starts). */
  | { readonly type: 'tools-status'; readonly available: boolean; readonly message?: string }
  /** A session-extras tool is waiting for the user to approve or reject an action (design D5). */
  | { readonly type: 'approval-request'; readonly id: string; readonly tool: string; readonly description: string; readonly hint?: string; readonly details?: string; readonly timeoutMs: number }
  | { readonly type: 'approval-resolved'; readonly id: string; readonly outcome: 'approved' | 'rejected' | 'timeout' | 'cancelled' };

/** One line of conversation history as shown to a person: text only. */
export interface HistoryEntry {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}
