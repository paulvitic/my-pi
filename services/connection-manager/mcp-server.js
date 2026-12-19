/**
 * MCP tool surface for browser control.
 *
 * `createMcpServer(controlServer)` registers the agent-facing tools and
 * translates each call onto the ControlServer API the CLI driver already
 * uses (dispatchCommand / proposeCommand / getStatus). It adds no wire
 * semantics of its own.
 *
 * Read-only tools run directly:   status, navigate, read-page
 * Mutations are proposals only:   propose-write-field, propose-select,
 *                                 propose-click, propose-submit
 * Every mutation waits for the user to accept it in the extension popup;
 * there is deliberately no direct-mutation tool.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export const TOOL_NAMES = Object.freeze([
  'status',
  'navigate',
  'read-page',
  'propose-write-field',
  'propose-select',
  'propose-click',
  'propose-submit'
]);

const DIRECT_TIMEOUT_MS = 20_000;
/**
 * Opening a new site waits for the user's decision in the extension (up to 60 s there), so the
 * call must outlast that plus the page wait and overhead.
 */
export const NAVIGATE_TIMEOUT_MS = 75_000;

const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/** Known server-thrown error codes -> guidance the agent can act on. */
const THROWN_ERRORS = {
  'no-executor-available':
    'No browser extension is connected and paired. Ask the user to open the extension popup, enter the pairing code shown by the server, and select a tab to bridge.',
  'command-timeout': 'The browser did not answer in time. The page may be busy or the extension may have disconnected.',
  'server-shutting-down': 'The browser control server is shutting down.',
  'submit-refused': 'Refused: submit-like commands must be proposed with propose-submit.',
  'approval-required': 'Refused: page changes must be proposed so the user can approve them.'
};

const FAILURE_HINTS = {
  'no-target-tab': 'No tab is bridged. Ask the user to open the extension popup and select the tab to control.',
  'page-not-readable': 'This page cannot be read (restricted or non-HTML page).',
  'no-page-snapshot': 'Element indexes come from read-page. Call read-page, then use the numbers it returns.',
  'stale-element-index': 'The page changed since it was read. Call read-page again and use fresh element numbers.',
  'field-not-found': 'No element matched that selector.',
  'challenge-detected': 'A CAPTCHA or verification step was detected. Ask the user to complete it in the browser, then continue.',
  busy: 'Another proposal is still awaiting the user. Wait for it to be decided before proposing the next action.',
  'proposal-timeout': 'The user did not respond in time. Nothing was changed.'
};

function failureText(data = {}) {
  const code = data.error || 'unknown-error';
  const hint = FAILURE_HINTS[code];
  const detail = data.message ? ` ${data.message}` : '';
  return `Failed: ${code}.${hint ? ' ' + hint : detail}`;
}

/** Run a ControlServer call and convert thrown errors into tool errors. */
async function guarded(fn) {
  try {
    return await fn();
  } catch (err) {
    const known = THROWN_ERRORS[err.message];
    return text(known ? `Failed: ${err.message}. ${known}` : `Failed: ${err.message}`, true);
  }
}

/** Render a read-page payload as compact, agent-friendly text. */
export function renderPage(page) {
  const lines = [`URL: ${page.url}`, `Title: ${page.title}`, '', '--- Page text ---', page.text || '(no visible text)', '', '--- Interactive elements ---'];
  for (const e of page.elements || []) {
    const kind = e.tag === 'a' ? 'link' : e.type ? `${e.tag}:${e.type}` : e.tag;
    let line = `[${e.index}] ${kind} ${JSON.stringify(e.name || '')}`;
    if (e.href) line += ` -> ${e.href}`;
    if (e.redacted) line += ' (value hidden)';
    else if (e.checked !== undefined) line += e.checked ? ' (checked)' : ' (unchecked)';
    else if (e.value) line += ` = ${JSON.stringify(e.value)}`;
    if (e.options) line += ` options: ${e.options.map((o) => o.value === o.label ? JSON.stringify(o.value) : `${JSON.stringify(o.value)} (${o.label})`).join(', ')}`;
    lines.push(line);
  }
  if (page.elementsTruncated) lines.push(`[... ${page.elementCount - page.elements.length} more elements not listed]`);
  if (page.textTruncated) lines.push('[page text was truncated]');
  return lines.join('\n');
}

/** Target args shared by the propose-* tools. */
const targetShape = {
  index: z.number().int().positive().optional().describe('Element number from the most recent read-page'),
  selector: z.string().optional().describe('CSS selector (use instead of index)')
};
const reasonShape = {
  reason: z.string().optional().describe('Short explanation shown to the user alongside the proposal')
};

function pickTarget({ index, selector }) {
  if (index !== undefined && selector !== undefined) return { error: 'Provide either index or selector, not both.' };
  if (index !== undefined) return { params: { index } };
  if (selector !== undefined) return { params: { selector } };
  return { params: {} };
}

/** Target label for the description the server records and the popup shows. */
const targetLabel = ({ index, selector }) => (index !== undefined ? `element #${index}` : selector ? `selector ${selector}` : 'the page form');
const withReason = (base, reason) => (reason ? `${base} \u2014 ${reason}` : base);

export function createMcpServer(controlServer, { proposalTimeoutMs } = {}) {
  const server = new McpServer({ name: 'browser-control', version: '0.1.0' });

  // Shared handler for every approval-gated tool.
  async function propose(action, params, description, doneText) {
    return guarded(async () => {
      const result = await controlServer.proposeCommand(action, params, description, proposalTimeoutMs);
      if (result.outcome === 'success') {
        return text(`${doneText} (approved by the user).${result.data ? ' ' + JSON.stringify(result.data) : ''}`);
      }
      if (result.outcome === 'rejected') {
        return text('The user rejected this action. Nothing was changed. Do not retry the same action; ask the user how to proceed.');
      }
      return text(failureText(result.data), true);
    });
  }

  server.registerTool('status', {
    description: 'Report whether a browser extension is connected and paired, and how many proposals are awaiting the user. Use this first when other tools report no connection.'
  }, async () => text(JSON.stringify(controlServer.getStatus())));

  server.registerTool('navigate', {
    description: "Load a URL in the user's bridged browser tab (their logged-in session). Opening a site other than the current one needs the user's permission in the extension: the call then waits up to a minute for their decision and fails if they decline or do not decide. Reports a challenge (CAPTCHA/OTP) if the page shows one.",
    inputSchema: { url: z.string().url().describe('Absolute URL to open') }
  }, ({ url }) => guarded(async () => {
    const r = await controlServer.dispatchCommand('navigate', { url }, NAVIGATE_TIMEOUT_MS);
    return r.outcome === 'success' ? text(`Navigated to ${r.data && r.data.url ? r.data.url : url}. Call read-page to see it.`) : text(failureText(r.data), true);
  }));

  server.registerTool('read-page', {
    description: 'Read the bridged tab: visible text plus a numbered list of interactive elements (links, buttons, inputs, selects). Use the element numbers as `index` in propose-* tools. Password values are never returned. Read-only: no approval needed.'
  }, () => guarded(async () => {
    const r = await controlServer.dispatchCommand('read-page', {}, DIRECT_TIMEOUT_MS);
    return r.outcome === 'success' ? text(renderPage(r.data)) : text(failureText(r.data), true);
  }));

  server.registerTool('propose-write-field', {
    description: 'Propose entering text into a field. NOTHING changes until the user accepts the proposal in the extension popup; waits for their decision.',
    inputSchema: { ...targetShape, value: z.string().describe('Text to enter'), ...reasonShape }
  }, (args) => {
    const t = pickTarget(args);
    if (t.error) return text(t.error, true);
    if (!t.params.index && !t.params.selector) return text('Provide an element index (from read-page) or a selector.', true);
    return propose('write-field', { ...t.params, value: args.value },
      withReason(`Enter ${JSON.stringify(args.value)} into ${targetLabel(args)}`, args.reason), 'Entered the value');
  });

  server.registerTool('propose-select', {
    description: 'Propose choosing a dropdown option (pass `option`, matched by value or label) or ticking/unticking a checkbox or radio (pass `checked`). NOTHING changes until the user accepts the proposal; waits for their decision.',
    inputSchema: {
      ...targetShape,
      option: z.string().optional().describe('Option value or visible label, for a <select>'),
      checked: z.boolean().optional().describe('Desired state, for a checkbox/radio'),
      ...reasonShape
    }
  }, (args) => {
    const t = pickTarget(args);
    if (t.error) return text(t.error, true);
    if (!t.params.index && !t.params.selector) return text('Provide an element index (from read-page) or a selector.', true);
    if ((args.option === undefined) === (args.checked === undefined)) return text('Provide exactly one of `option` (dropdown) or `checked` (checkbox/radio).', true);
    if (args.option !== undefined) {
      return propose('select-option', { ...t.params, value: args.option },
        withReason(`Choose ${JSON.stringify(args.option)} in ${targetLabel(args)}`, args.reason), 'Selected the option');
    }
    return propose('set-checkbox', { ...t.params, checked: args.checked },
      withReason(`Set ${targetLabel(args)} to ${args.checked ? 'checked' : 'unchecked'}`, args.reason), 'Updated the checkbox');
  });

  server.registerTool('propose-click', {
    description: 'Propose clicking a link or button. Every click needs approval because a link cannot be told apart from an action. NOTHING happens until the user accepts the proposal; waits for their decision. Call read-page afterwards to see the result.',
    inputSchema: { ...targetShape, ...reasonShape }
  }, (args) => {
    const t = pickTarget(args);
    if (t.error) return text(t.error, true);
    if (!t.params.index && !t.params.selector) return text('Provide an element index (from read-page) or a selector.', true);
    return propose('click', t.params, withReason(`Click ${targetLabel(args)}`, args.reason), 'Clicked');
  });

  server.registerTool('propose-submit', {
    description: 'Propose submitting a form (target a form, a submit button, or any field inside the form; omit the target when the page has a single form). The submission happens only after the user accepts the proposal; waits for their decision.',
    inputSchema: { ...targetShape, ...reasonShape }
  }, (args) => {
    const t = pickTarget(args);
    if (t.error) return text(t.error, true);
    return propose('submit', t.params, withReason(`Submit ${targetLabel(args)}`, args.reason), 'Submitted');
  });

  return server;
}
