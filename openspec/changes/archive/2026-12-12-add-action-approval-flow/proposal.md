# Proposal

## Why

The server can currently dispatch commands that execute immediately without user knowledge. For a system that will eventually be driven by an AI agent, every browser action should require explicit human approval. This change introduces a propose-and-approve flow where the server proposes an action, the user reviews and accepts or rejects it in the extension popup, and only accepted actions execute.

## What Changes

- New message types: `propose` (server to extension), `approval-response` (extension to server), and `execute` (server to extension after acceptance).
- Server gains a `proposeCommand()` method alongside existing `dispatchCommand()`. Proposals carry a human-readable description of what will happen.
- Extension handles `propose` messages by displaying an approval panel in the popup with the action description and Accept/Reject buttons.
- On accept: extension executes the proposed action against the bridged tab and returns the result to the server.
- On reject: extension returns a rejection result without executing anything.
- Existing `command`/`result` flow remains unchanged for backward compatibility during the POC phase.

## Capabilities

### New Capabilities

- `action-approval`: Defines the human-in-the-loop approval protocol: how the server proposes actions, how the extension presents them for user decision, and how accept/reject outcomes are communicated back. Covers the message contract, timeout behavior for unanswered proposals, and the relationship between proposals and the existing command execution flow.

### Modified Capabilities

- `extension-command-channel`: Adds new message types (`propose`, `approval-response`, `execute`) to the channel contract. The existing command/result contract is preserved but supplemented by the proposal flow.

## Impact

- `src/shared/messages.js`: Add `propose`, `approval-response`, `execute` message constructors.
- `src/server/index.js`: Add `proposeCommand()` method with pending-proposal tracking and timeout.
- `src/extension/background.js`: Handle `propose` messages; show approval UI; execute on accept; return results.
- `src/extension/popup.html` + `popup.js`: Approval panel with action description, Accept/Reject buttons, timeout indicator.
- `tests/`: New tests for proposal flow, acceptance, rejection, and timeout.
- No new manifest permissions. No breaking changes to existing command flow.