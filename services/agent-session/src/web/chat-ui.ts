/**
 * DOM glue for the chat page. All model and service text goes in through `textContent`,
 * never as HTML: model output can echo untrusted web page content.
 *
 * `mount()` takes the document and `fetch` explicitly so tests can drive it without a browser.
 */

import {
  APPROVAL_MESSAGE,
  awaitingApproval,
  createSseParser,
  describeModelBusy,
  describeSendFailure,
  initialState,
  reduce,
  statusLine,
  type ClientAction,
  type ChatEvent,
  type ChatMessage,
  type ChatState,
} from './chat-core.ts';
import { createTokenStore, authHeader, type AuthFetchLike } from './auth.ts';
import { mountLogin, type MountedLogin } from './login.ts';

export interface MountOptions {
  readonly fetch: AuthFetchLike;
  /** Delay before re-opening the event stream after it drops. */
  readonly retryMs?: number;
  /**
   * Storage for the session token (sessionStorage in production). When absent and identity is
   * enabled, a 401 reveals the login overlay instead of reloading.
   */
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /**
   * Force the identity-enabled code path on regardless of server responses (tests).
   * In production the page discovers auth by observing a 401 from /api/history.
   */
  readonly identityEnabled?: boolean;
}

export interface Mounted {
  getState(): ChatState;
  /** Resolves once history has loaded and the event stream is open. */
  readonly ready: Promise<void>;
  stop(): void;
}

function byId<T extends HTMLElement>(doc: Document, id: string): T {
  const el = doc.getElementById(id);
  if (!el) throw new Error(`chat page is missing #${id}`);
  return el as T;
}

export function mount(doc: Document, options: MountOptions): Mounted {
  const doFetch = options.fetch;
  const retryMs = options.retryMs ?? 1500;
  const tokens = createTokenStore(options.storage);


  const messagesEl = byId<HTMLElement>(doc, 'messages');
  const approvalEl = byId<HTMLElement>(doc, 'approval');
  const toolsNoticeEl = byId<HTMLElement>(doc, 'tools-notice');
  const proposalsEl = byId<HTMLElement>(doc, 'proposals');
  const statusEl = byId<HTMLElement>(doc, 'status');
  const errorEl = byId<HTMLElement>(doc, 'error');
  const form = byId<HTMLFormElement>(doc, 'composer');
  const input = byId<HTMLTextAreaElement>(doc, 'input');
  const sendBtn = byId<HTMLButtonElement>(doc, 'send');
  const stopBtn = byId<HTMLButtonElement>(doc, 'stop');
  const newChatBtn = byId<HTMLButtonElement>(doc, 'new-chat');

  let state = initialState();
  let rendered: HTMLElement[] = [];
  let closed = false;
  let abort: AbortController | undefined;

  function setText(el: HTMLElement, text: string | null): void {
    if (text === null) {
      el.hidden = true;
      el.textContent = '';
    } else {
      el.hidden = false;
      if (el.textContent !== text) el.textContent = text;
    }
  }

  function renderMessages(messages: readonly ChatMessage[]): void {
    if (messages.length < rendered.length) {
      messagesEl.textContent = '';
      rendered = [];
    }
    messages.forEach((m, i) => {
      let el = rendered[i];
      if (!el) {
        el = doc.createElement('div');
        messagesEl.appendChild(el);
        rendered.push(el);
      }
      const cls = `message ${m.role}`;
      if (el.className !== cls) el.className = cls;
      if (el.textContent !== m.text) el.textContent = m.text;
    });
  }

  /** One card per waiting proposal. Text goes in through textContent only. */
  function renderProposals(): void {
    const wanted = state.proposals.map((p) => p.id);
    for (const el of [...proposalsEl.children] as HTMLElement[]) {
      if (!wanted.includes(el.dataset['id'] ?? '')) el.remove();
    }
    for (const p of state.proposals) {
      if ([...proposalsEl.children].some((c) => (c as HTMLElement).dataset['id'] === p.id)) continue;
      const card = doc.createElement('div');
      card.className = 'proposal';
      card.dataset['id'] = p.id;
      card.setAttribute('role', 'group');
      const title = doc.createElement('p');
      title.className = 'proposal-title';
      title.textContent = `Approve this action? ${p.description}`;
      card.appendChild(title);
      if (p.hint) {
        const hint = doc.createElement('p');
        hint.className = 'proposal-hint';
        hint.textContent = p.hint;
        card.appendChild(hint);
      }
      if (p.details) {
        const details = doc.createElement('pre');
        details.className = 'proposal-details';
        details.tabIndex = 0;
        details.textContent = p.details;
        card.appendChild(details);
      }
      const actions = doc.createElement('div');
      actions.className = 'proposal-actions';
      for (const [label, decision] of [['Approve', 'approve'], ['Reject', 'reject']] as const) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.dataset['decision'] = decision;
        if (decision === 'reject') btn.className = 'secondary';
        btn.addEventListener('click', () => {
          for (const b of card.querySelectorAll('button')) (b as HTMLButtonElement).disabled = true;
          void postJson('/api/approvals', { id: p.id, decision }).then((res) => {
            if (res && !res.ok && res.status !== 409 && res.status !== 404) {
              dispatch({ type: 'notice', message: 'Could not send your decision. Please try again.' });
              for (const b of card.querySelectorAll('button')) (b as HTMLButtonElement).disabled = false;
            }
          });
        });
        actions.appendChild(btn);
      }
      card.appendChild(actions);
      proposalsEl.appendChild(card);
    }
  }

  function render(): void {
    const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 80;
    renderMessages(state.messages);
    renderProposals();
    setText(toolsNoticeEl, state.toolsNotice);
    setText(approvalEl, awaitingApproval(state) ? APPROVAL_MESSAGE : null);
    setText(statusEl, statusLine(state));
    setText(errorEl, state.error);
    input.disabled = state.running;
    sendBtn.disabled = state.running;
    stopBtn.hidden = !state.running;
    newChatBtn.disabled = state.running;
    if (nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function dispatch(action: ChatEvent | ClientAction): void {
    state = reduce(state, action);
    render();
  }

  /** Headers for an API request, including the bearer token when one exists. */
  function apiHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { ...extra, ...(authHeader(tokens.get()) ?? {}) };
  }

  async function postJson(path: string, body: unknown): Promise<Response | undefined> {
    try {
      return await doFetch(path, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      });
    } catch {
      return undefined;
    }
  }

  /** Show the login overlay and stop the chat UI; called when the server rejects our token. */
  let loginUi: MountedLogin | undefined;
  function showLogin(): void {
    if (loginUi) return;
    closed = true;
    abort?.abort();
    const overlay = doc.getElementById('auth-overlay');
    const mainEl = doc.getElementById('chat-main');
    if (overlay) overlay.hidden = false;
    if (mainEl) mainEl.hidden = true;
    loginUi = mountLogin(doc, {
      fetch: doFetch,
      storage: options.storage,
      onSuccess: () => doc.location.reload(),
    });
  }

  async function loadHistory(): Promise<void> {
    try {
      const res = await doFetch('/api/history', { headers: apiHeaders() });
      if (res.status === 401) {
        showLogin();
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { messages?: ChatMessage[]; running?: boolean };
      dispatch({ type: 'history', messages: data.messages ?? [], running: data.running === true });
    } catch {
      // The stream loop will retry.
    }
  }

  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });

  async function streamLoop(): Promise<void> {
    let first = true;
    while (!closed) {
      abort = new AbortController();
      try {
        const res = await doFetch('/api/events', { signal: abort.signal, headers: apiHeaders() });
        if (res.status === 401) {
          showLogin();
          return;
        }
        if (res.ok && res.body) {
          await loadHistory(); // catch up on anything missed before (re)connecting
          if (first) {
            first = false;
            markReady();
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          const parser = createSseParser();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const event of parser.push(decoder.decode(value, { stream: true }))) dispatch(event);
          }
        }
      } catch {
        // dropped or aborted; fall through to the retry wait
      }
      if (closed) break;
      await new Promise((r) => setTimeout(r, retryMs));
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || state.running) return;
    input.value = '';
    dispatch({ type: 'user-message', text });
    void postJson('/api/messages', { message: text }).then((res) => {
      if (res?.status === 401) {
        showLogin();
        return;
      }
      if (res && res.status === 409) {
        // Another person may be using the local model: say who, instead of "still answering".
        void res.json().then(
          (body: unknown) => dispatch({ type: 'send-failed', message: describeModelBusy(body) ?? describeSendFailure(409) }),
          () => dispatch({ type: 'send-failed', message: describeSendFailure(409) }),
        );
        return;
      }
      if (!res || !res.ok) dispatch({ type: 'send-failed', message: describeSendFailure(res?.status) });
    });
  });

  // Enter sends; Shift+Enter makes a new line.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  stopBtn.addEventListener('click', () => {
    void postJson('/api/stop', {});
  });

  newChatBtn.addEventListener('click', () => {
    if (state.running) return;
    void postJson('/api/reset', {}).then((res) => {
      if (res?.status === 401) {
        showLogin();
        return;
      }
      if (res?.ok) dispatch({ type: 'reset' });
      else dispatch({ type: 'notice', message: describeSendFailure(res?.status) });
    });
  });

  render();
  void streamLoop();

  return {
    getState: () => state,
    ready,
    stop: () => {
      closed = true;
      abort?.abort();
    },
  };
}

// In a browser, start the page. Under Node (tests) there is no document, so nothing runs.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  mount(document, { fetch: window.fetch.bind(window), storage: window.sessionStorage });
}
