/**
 * Pure chat-page logic: no DOM, no network. Runs in the browser and, for tests, directly
 * under Node.
 *
 * `ChatEvent` mirrors the service events (src/types.ts `ServiceEvent`); a test keeps the two
 * assignable. Page code cannot import src/types.ts because the page is compiled on its own.
 */

export type ChatEvent =
  | { readonly type: 'run-start' }
  | { readonly type: 'text-delta'; readonly delta: string }
  | { readonly type: 'tool-start'; readonly id: string; readonly name: string; readonly approval: boolean }
  | { readonly type: 'tool-end'; readonly id: string; readonly name: string; readonly ok: boolean }
  | { readonly type: 'run-end'; readonly aborted: boolean }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'tools-status'; readonly available: boolean; readonly message?: string }
  | { readonly type: 'approval-request'; readonly id: string; readonly tool: string; readonly description: string; readonly hint?: string; readonly details?: string; readonly timeoutMs: number }
  | { readonly type: 'approval-resolved'; readonly id: string; readonly outcome: 'approved' | 'rejected' | 'timeout' | 'cancelled' };

/** Things the page itself does. */
export type ClientAction =
  | { readonly type: 'history'; readonly messages: readonly ChatMessage[]; readonly running: boolean }
  | { readonly type: 'user-message'; readonly text: string }
  | { readonly type: 'send-failed'; readonly message: string }
  | { readonly type: 'reset' }
  | { readonly type: 'notice'; readonly message: string };

export interface ChatMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface ToolActivity {
  readonly id: string;
  readonly name: string;
  readonly approval: boolean;
  readonly done: boolean;
  readonly ok: boolean;
}

/** An action a tool wants to take, waiting for the user's decision in the chat page. */
export interface ProposalCard {
  readonly id: string;
  readonly tool: string;
  readonly description: string;
  readonly hint?: string;
  /** Longer text to read before deciding, shown in a scrollable block. */
  readonly details?: string;
}

export interface ChatState {
  readonly messages: readonly ChatMessage[];
  readonly running: boolean;
  /** Tools of the current run. Cleared when the run ends. */
  readonly tools: readonly ToolActivity[];
  /** True while the last assistant message can still receive streamed text. */
  readonly assistantOpen: boolean;
  readonly error: string | null;
  /** Proposals from session-extras tools still waiting for a decision. */
  readonly proposals: readonly ProposalCard[];
  /** Plain-language notice while the browser tools are not available; null when they are (or not yet known). */
  readonly toolsNotice: string | null;
}

export const initialState = (): ChatState => ({ messages: [], running: false, tools: [], assistantOpen: false, error: null, proposals: [], toolsNotice: null });

/** Pi spells MCP tools `mcp__browser_control__read_page`; accept either spelling. */
const TOOL_PREFIXES = ['mcp__browser-control__', 'mcp__browser_control__'];

const STATUS_LABELS: Readonly<Record<string, string>> = {
  status: 'Checking the browser connection…',
  navigate: 'Opening a page…',
  'read-page': 'Reading the page…',
  'propose-write-field': 'Preparing to fill in a field…',
  'propose-select': 'Preparing to choose an option…',
  'propose-click': 'Preparing to click…',
  'propose-submit': 'Preparing to submit a form…',
};

/** Plain-language line for a tool; arguments and results are never shown. */
export function toolLabel(name: string): string {
  const prefix = TOOL_PREFIXES.find((p) => name.startsWith(p));
  const base = (prefix ? name.slice(prefix.length) : name).replaceAll('_', '-');
  return STATUS_LABELS[base] ?? 'Working…';
}

export const APPROVAL_MESSAGE =
  'Waiting for your approval in the browser extension. Nothing will change until you decide.';

export function reduce(state: ChatState, action: ChatEvent | ClientAction): ChatState {
  switch (action.type) {
    case 'history':
      return { ...state, messages: [...action.messages], running: action.running, assistantOpen: false, tools: action.running ? state.tools : [] };

    case 'user-message':
      return { ...state, messages: [...state.messages, { role: 'user', text: action.text }], running: true, assistantOpen: false, error: null };

    case 'send-failed':
      return { ...state, running: false, error: action.message, tools: [] };

    case 'notice':
      return { ...state, error: action.message };

    case 'reset':
      // The tools notice stays until the new conversation reports its own status.
      return { ...initialState(), toolsNotice: state.toolsNotice };

    case 'run-start':
      return { ...state, running: true, error: null, tools: [], assistantOpen: false };

    case 'text-delta': {
      const last = state.messages[state.messages.length - 1];
      if (state.assistantOpen && last && last.role === 'assistant') {
        return { ...state, messages: [...state.messages.slice(0, -1), { role: 'assistant', text: last.text + action.delta }] };
      }
      return { ...state, messages: [...state.messages, { role: 'assistant', text: action.delta }], assistantOpen: true };
    }

    case 'tool-start':
      return {
        ...state,
        assistantOpen: false,
        tools: [...state.tools, { id: action.id, name: action.name, approval: action.approval, done: false, ok: true }],
      };

    case 'tool-end':
      return { ...state, tools: state.tools.map((t) => (t.id === action.id ? { ...t, done: true, ok: action.ok } : t)) };

    case 'run-end':
      return { ...state, running: false, tools: [], assistantOpen: false };

    case 'error':
      return { ...state, error: action.message };

    case 'tools-status':
      return { ...state, toolsNotice: action.available ? null : (action.message ?? 'The browser tools are not available right now, so I can only chat.') };

    case 'approval-request':
      if (state.proposals.some((p) => p.id === action.id)) return state;
      return {
        ...state,
        proposals: [...state.proposals, { id: action.id, tool: action.tool, description: action.description, ...(action.hint !== undefined ? { hint: action.hint } : {}), ...(action.details !== undefined ? { details: action.details } : {}) }],
      };

    case 'approval-resolved':
      return { ...state, proposals: state.proposals.filter((p) => p.id !== action.id) };
  }
}

/** True while a tool that needs the user's decision in the extension is running. */
export const awaitingApproval = (state: ChatState): boolean => state.tools.some((t) => t.approval && !t.done);

/** Status line for the tool currently running (approval tools use the approval notice instead). */
export function statusLine(state: ChatState): string | null {
  const active = [...state.tools].reverse().find((t) => !t.done && !t.approval);
  return active ? toolLabel(active.name) : null;
}

// ---------------------------------------------------------------- server-sent events

export interface SseParser {
  /** Feed a chunk of text; returns the complete events it finished. */
  push(chunk: string): ChatEvent[];
}

const EVENT_TYPES: ReadonlySet<string> = new Set(['run-start', 'text-delta', 'tool-start', 'tool-end', 'run-end', 'error', 'approval-request', 'approval-resolved', 'tools-status']);

/** Incremental parser for the service's event stream. Comments, retry hints and unknown events are skipped. */
export function createSseParser(): SseParser {
  let buffer = '';
  return {
    push(chunk: string): ChatEvent[] {
      buffer += chunk.replace(/\r\n/g, '\n');
      const out: ChatEvent[] = [];
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end < 0) break;
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let name = '';
        const data: string[] = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) name = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        }
        if (!EVENT_TYPES.has(name) || data.length === 0) continue;
        try {
          const parsed: unknown = JSON.parse(data.join('\n'));
          if (typeof parsed === 'object' && parsed !== null && (parsed as { type?: unknown }).type === name) {
            out.push(parsed as ChatEvent);
          }
        } catch {
          // Ignore a malformed frame rather than breaking the stream.
        }
      }
      return out;
    },
  };
}

/**
 * The sentence to show when the service refuses a message because another person is using the
 * local model (a 409 whose body says `model-busy`); undefined for any other answer.
 */
export function describeModelBusy(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const o = body as Record<string, unknown>;
  if (o['error'] !== 'model-busy') return undefined;
  if (typeof o['message'] === 'string' && o['message'] !== '') return o['message'];
  const holder = typeof o['holder'] === 'object' && o['holder'] !== null ? (o['holder'] as Record<string, unknown>)['displayName'] : undefined;
  return `${typeof holder === 'string' && holder !== '' ? holder : 'Someone else'} is using the local model right now. It can serve one person at a time, so please try again in a moment.`;
}

/** Plain-language text for a failed request. */
export function describeSendFailure(status: number | undefined): string {
  switch (status) {
    case 409:
      return 'The assistant is still answering. Please wait until it has finished.';
    case 400:
      return 'That message could not be sent. Please type something and try again.';
    case 403:
    case 415:
      return 'This page is not allowed to talk to the assistant. Open it from the address shown when the service started.';
    case undefined:
      return 'Could not reach the assistant. Check that the service is running.';
    default:
      return 'Something went wrong while sending your message. Please try again.';
  }
}
