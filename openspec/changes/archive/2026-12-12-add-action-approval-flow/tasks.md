# Tasks

## 1. Shared Message Contract

- [x] 1.1 Add `createProposal(id, name, params, description)` helper to src/shared/messages.js producing `{ id, name, params, description }`; verify messages.test.js covers the shape and passes
- [x] 1.2 Extend createResult (or document usage) to allow outcome `'rejected'` and failure data `{ error: 'proposal-timeout' }`; verify unit tests cover all proposal outcome values (`success`, `failure`, `rejected`, timeout-failure)

## 2. Server Proposal API

- [x] 2.1 Implement `proposeCommand(name, params, description, timeoutMs)` in src/server/index.js modeled on dispatchCommand: safety checks, single-pending-proposal guard ("busy" rejection), sends `{ type: 'propose', ... }` over the paired WebSocket; verify with a test that proposes while another proposal is pending and asserts the busy outcome
- [x] 2.2 Handle incoming `result` messages for proposal ids distinctly from commands: resolve/reject the pending proposal promise based on outcome (`success`/`failure`/`rejected`) without treating rejected as an error crash; verify tests cover accepted, rejected, and timeout paths
- [x] 2.3 Extend AuditLog with approval fields (`approvalDecision: 'accepted'|'rejected'|'expired'`, optional `executionOutcome`) via updateExecutionOutcome or a new method; verify audit-log.test.js covers logging a proposal at propose time (`dispatchOutcome: 'proposed'`) and updating it on each decision path

## 3. Extension Proposal Handling (background.js)

- [x] 3.1 Add `propose` case to the message handler: store pending proposal in a Map keyed by id with a 60s expiry timer; reject new proposals while one is pending with a busy result; verify handler stores state and rejects concurrent proposals in tests
- [x] 3.2 Implement timeout expiry: when a pending proposal exceeds 60s, clear it and send `{ type: 'result', id, outcome: 'failure', data: { error: 'proposal-timeout' } }`; verify expiry fires and clears state in a test (use short fake timers/mocked timeout)
- [x] 3.3 Expose pending-proposal state (id, description, expiresAt) via the existing `get-status` response so the popup can render the approval panel; verify get-status returns proposal fields when a proposal is pending and null otherwise

## 4. Popup Approval Panel

- [x] 4.1 Add an approval view section to popup.html (action description, collapsible command name/params, target tab info, countdown, Accept green / Reject red buttons), hidden by default; verify it renders without errors when the extension is loaded
- [x] 4.2 In popup.js, switch to the approval view when a pending proposal is detected via status polling; render countdown from expiresAt and return to normal view after decision/expiry with result feedback; verify view transition with manual load or mocked status messages
- [x] 4.3 Wire Accept/Reject buttons to chrome.runtime messages that resolve/reject the pending proposal in background.js and execute-or-abort accordingly; verify accept executes the action and reject sends a `rejected` result without executing (test + manual check)

## 5. Integration Verification

- [x] 5.1 Run full acceptance sequence manually (after add-tab-bridging is applied): start server, pair extension, select tab, propose an action — verify approval panel appears, accept executes against the bridged tab and audit log shows accepted + execution result under one id; repeat rejecting and letting one expire (60s), verifying audit entries `accepted`/`rejected`/`expired` and no execution on reject/expire
- [x] 5.2 Verify backward compatibility: dispatch a direct `command` while no proposals are pending and confirm it executes exactly as before; run full test suite (`npm test`) and confirm all existing tests still pass

## Workflow follow-up

- Archive the change once implementation and review are complete.