/**
 * Loads the real extension service worker (packages/browser-extension/background.js) into a Node
 * `vm` sandbox with a mocked `chrome` object, and exposes the pieces tests need.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const SOURCE = readFileSync(join(import.meta.dirname, '..', '..', 'packages', 'browser-extension', 'background.js'), 'utf8');

const HOOK = `globalThis.__ext = {
  parseWebUrl, currentOriginOf, checkNavigation, recordSiteRequest, allowSiteRequest, dismissSiteRequest,
  resetSiteAccess, isOwnExtensionPage, executeNavigate,
  allowed: () => [...allowedOrigins], requests: () => [...siteRequests],
  connect, handleCommand, handleMessage, disconnect, executeApprovedProposal, rejectPendingProposal,
  getPendingProposal: () => pendingProposal,
  setBridgedTabId: (id) => { bridgedTabId = id; },
  getBridgedTabId: () => bridgedTabId,
  sim: (sent) => { ws = { readyState: 1, send: (d) => sent.push(JSON.parse(d)), close() {} }; paired = true; }
};`;

export interface TabInfo {
  id: number;
  url?: string;
  pendingUrl?: string;
}

export interface Ext {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  api: Record<string, any>;
  tabs: Record<number, TabInfo | undefined>;
  calls: { tabsUpdate: Record<string, unknown>[]; executeScript: number; notifications: Record<string, unknown>[]; cleared: string[]; storage: number };
  sent: Record<string, unknown>[];
  /** Deliver a message to the extension's runtime.onMessage handlers, as the popup (or anyone else) would. */
  runtimeMessage(message: Record<string, unknown>, sender?: Record<string, unknown>): Promise<unknown>;
  /** Fire the tab-removed listeners. */
  closeTab(tabId: number): void;
  /** Press a button on a notification, as the user would. */
  notificationButton(id: string, index: number): void;
  /** Click the body of a notification. */
  notificationClick(id: string): void;
  /** Times the extension asked the browser to open its popup. */
  popupOpens: () => number;
  /** Normalise objects from the sandbox's realm for deep equality. */
  plain<T = unknown>(value: unknown): T;
}

export const EXTENSION_ID = 'test-extension-id';
export const POPUP_SENDER = { id: EXTENSION_ID };

export interface SandboxOptions {
  tabs?: Record<number, TabInfo>;
  /** What chrome.scripting.executeScript returns (default: no challenge). */
  onScript?: (injection: unknown) => unknown;
  /** Skip the extension's one-second wait after a navigation (the proposal timers are untouched). */
  fastNavigation?: boolean;
  /** Rewrites the extension source before it is loaded (used to prove tests catch a missing check). */
  transformSource?: (source: string) => string;
  /** How long a navigation waits for the user's decision about a new site (default here: 30 ms; the real value is 60 s). */
  siteWaitMs?: number;
  /** A real WebSocket class for whole-chain tests. When given, the extension connects itself (use `api.connect(code)`). */
  webSocket?: unknown;
  /** Called when the extension navigates a tab, so a test can move the fake tab. */
  onTabUpdate?: (tabId: number, props: Record<string, unknown>, tabs: Record<number, TabInfo | undefined>) => void;
}

export function createExtension(options: SandboxOptions = {}): Ext {
  const tabs: Record<number, TabInfo | undefined> = { ...(options.tabs ?? {}) };
  const calls: Ext['calls'] = { tabsUpdate: [], executeScript: 0, notifications: [], cleared: [], storage: 0 };
  let popupOpens = 0;
  const buttonListeners: ((id: string, i: number) => void)[] = [];
  const clickListeners: ((id: string) => void)[] = [];
  const sent: Ext['sent'] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const messageHandlers: any[] = [];
  const removedListeners: ((id: number) => void)[] = [];

  const chrome = {
    runtime: {
      id: EXTENSION_ID,
      onMessage: { addListener: (fn: unknown) => messageHandlers.push(fn) },
      onSuspend: { addListener: () => {} },
      sendMessage: () => Promise.resolve(),
    },
    tabs: {
      get: async (id: number) => {
        const t = tabs[id];
        if (!t) throw new Error(`No tab with id: ${id}`);
        return t;
      },
      query: async () => [],
      update: async (id: number, props: Record<string, unknown>) => {
        calls.tabsUpdate.push({ id, ...props });
        options.onTabUpdate?.(id, props, tabs);
      },
      onRemoved: { addListener: (fn: (id: number) => void) => removedListeners.push(fn) },
    },
    scripting: {
      executeScript: async (injection: unknown) => {
        calls.executeScript++;
        return options.onScript ? options.onScript(injection) : [{ result: { detected: false } }];
      },
    },
    notifications: {
      // create(options) or create(id, options), like the real API
      create: (a: unknown, b?: Record<string, unknown>) => {
        calls.notifications.push(typeof a === 'string' ? { id: a, ...b } : (a as Record<string, unknown>));
      },
      clear: (id: string) => {
        calls.cleared.push(id);
      },
      onButtonClicked: { addListener: (fn: (id: string, i: number) => void) => buttonListeners.push(fn) },
      onClicked: { addListener: (fn: (id: string) => void) => clickListeners.push(fn) },
    },
    action: { openPopup: () => { popupOpens++; return Promise.resolve(); } },
    // Any use of persistent storage is recorded; the policy must never touch it.
    storage: new Proxy({}, { get: () => { calls.storage++; return { get: async () => ({}), set: async () => {} }; } }),
  };

  const context = vm.createContext({
    chrome,
    WebSocket: options.webSocket ?? class { static OPEN = 1; },
    console: { log() {}, warn() {}, error() {} },
    setTimeout: options.fastNavigation === false ? setTimeout : (fn: () => void, ms?: number) => setTimeout(fn, ms === 1000 ? 0 : ms),
    clearTimeout,
    URL,
  });
  const waitNeedle = 'const SITE_DECISION_WAIT_MS = 60000;';
  if (!SOURCE.includes(waitNeedle)) throw new Error('SITE_DECISION_WAIT_MS moved: update the sandbox helper');
  const withWait = SOURCE.replace(waitNeedle, `const SITE_DECISION_WAIT_MS = ${options.siteWaitMs ?? 30};`);
  vm.runInContext((options.transformSource ? options.transformSource(withWait) : withWait) + HOOK, context);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api = (context as any).__ext as Ext['api'];
  if (!options.webSocket) api['sim'](sent);

  return {
    api,
    tabs,
    calls,
    sent,
    runtimeMessage: (message, sender = POPUP_SENDER) =>
      new Promise((resolve) => {
        let answered = false;
        const respond = (value: unknown): void => {
          answered = true;
          resolve(JSON.parse(JSON.stringify(value ?? null)));
        };
        let pending = false;
        for (const h of messageHandlers) {
          if (h(message, sender, respond) === true) pending = true;
        }
        if (!pending && !answered) resolve(undefined);
      }),
    closeTab: (tabId) => {
      for (const l of removedListeners) l(tabId);
    },
    notificationButton: (id, index) => {
      for (const l of buttonListeners) l(id, index);
    },
    notificationClick: (id) => {
      for (const l of clickListeners) l(id);
    },
    popupOpens: () => popupOpens,
    plain: <T>(v: unknown): T => JSON.parse(JSON.stringify(v)) as T,
  };
}
