/**
 * Shared message types for the control channel.
 *
 * Commands: { id, name, params }
 * Results:  { id, outcome, data? }
 *
 * Proposal flow (approval):
 *   Proposals: { type: 'propose', id, name, params, description }
 *     Sent server -> extension; carries an action awaiting user decision.
 *     The `id` correlates with the result the extension sends back.
 *   Result outcomes for proposals:
 *     'success'  — user accepted and the action executed successfully
 *     'failure'  — execution failed, or data.error === 'proposal-timeout'
 *                  when no decision arrived within the timeout window
 *     'rejected' — user explicitly rejected; the action did NOT execute
 *
 * Proposal results reuse createResult(id, outcome, data):
 *   createResult(id, 'success', { value: ... })              // accepted + executed OK
 *   createResult(id, 'failure', { error: 'execution-error' }) // accepted, execution failed
 *   createResult(id, 'rejected')                              // user rejected
 *   createResult(id, 'failure', { error: 'proposal-timeout' }) // expired unanswered
 */

export function createCommand(id, name, params = {}) {
  return { id, name, params };
}

/**
 * Build a proposal message (server -> extension).
 * @param {string} id - Correlation identifier (shared with the eventual result).
 * @param {string} name - Action name, e.g. 'navigate'.
 * @param {object} params - Action parameters.
 * @param {string} description - Human-readable summary shown to the user for approval.
 */
export function createProposal(id, name, params = {}, description) {
  return { type: 'propose', id, name, params, description };
}

/**
 * Build a result message (extension -> server).
 * `outcome` is one of 'success', 'failure', or 'rejected' (the last used for
 * proposal rejections; 'failure' + data.error 'proposal-timeout' for expiry).
 * @param {string} id - Correlation identifier matching the command/proposal.
 * @param {'success'|'failure'|'rejected'} outcome
 * @param {object} [data] - Optional payload (execution data or error details).
 */
export function createResult(id, outcome, data = null) {
  const result = { id, outcome };
  if (data !== null) {
    result.data = data;
  }
  return result;
}

export function serializeCommand(command) {
  return JSON.stringify(command);
}

export function deserializeCommand(json) {
  return JSON.parse(json);
}

export function serializeResult(result) {
  return JSON.stringify(result);
}

export function deserializeResult(json) {
  return JSON.parse(json);
}

// --- Tab bridging message shapes (popup <-> service worker) ---

/**
 * Popup asks the service worker to bridge (target) a specific tab.
 * @param {number} tabId - The browser tab ID to bridge.
 */
export function createSelectTab(tabId) {
  return { type: 'select-tab', tabId };
}

/**
 * Service worker confirms the tab was bridged successfully.
 * @param {number} tabId - The bridged tab ID.
 */
export function createTabSelected(tabId) {
  return { type: 'tab-selected', tabId };
}
// --- Agent-facing action vocabulary (MCP surface <-> extension) ---

/**
 * Actions that mutate the page. These may ONLY reach the page through the
 * proposal path (propose -> user accept -> execute); a direct `command`
 * carrying one of these names is refused by the server and the extension.
 *
 *   write-field   { selector | index, value }          enter text into a field
 *   select-option { selector | index, value }          choose a dropdown option
 *   set-checkbox  { selector | index, checked }        tick/untick a checkbox or radio
 *   click         { selector | index }                 activate a link or button
 *   submit        { selector | index? }                submit a form / activate a submit control
 *
 * `index` refers to an element number from the most recent `read-page`
 * snapshot; `selector` is a CSS selector. Exactly one should be given.
 */
export const MUTATION_ACTIONS = Object.freeze([
  'write-field',
  'select-option',
  'set-checkbox',
  'click',
  'submit'
]);

/**
 * Actions that never change the page and may be dispatched directly.
 *   navigate   { url }        (kept direct; challenge detection applies)
 *   read-field { selector }
 *   read-page  {}             visible text + numbered interactive elements
 */
export const READ_ONLY_ACTIONS = Object.freeze(['navigate', 'read-field', 'read-page']);

/** True when `name` is a page-mutating action that requires approval. */
export function isMutationAction(name) {
  return typeof name === 'string' && MUTATION_ACTIONS.includes(name);
}

/**
 * read-page result payload (result.data on outcome 'success'):
 *   {
 *     url, title,
 *     text,               // visible text, capped; see textTruncated
 *     textTruncated,      // boolean
 *     elements: [         // numbered interactive elements, capped
 *       { index, tag, type?, name, href?, value?, checked?, options?, redacted? }
 *     ],
 *     elementCount,       // total found (may exceed elements.length)
 *     elementsTruncated   // boolean
 *   }
 * Password inputs are listed with `redacted: true` and no `value`.
 */
export const READ_PAGE_LIMITS = Object.freeze({ maxTextChars: 20000, maxElements: 300 });

/** Error codes used for element-index addressing failures. */
export const ELEMENT_ERRORS = Object.freeze({
  STALE_INDEX: 'stale-element-index',
  NO_SNAPSHOT: 'no-page-snapshot',
  NOT_FOUND: 'field-not-found'
});

/**
 * Local status snapshot answered by the server itself (no extension
 * round-trip); used by the MCP `status` tool.
 */
export function createStatusSnapshot({ paired, pendingProposals = 0, pendingCommands = 0 } = {}) {
  return { paired: Boolean(paired), pendingProposals, pendingCommands };
}
