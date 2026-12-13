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