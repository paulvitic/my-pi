# Proposal

## Why

The browser control POC works end-to-end over WebSocket, but its only runtime consumers are the test suite and a manual CLI driver — no AI agent can reach it. The platform's purpose is for agents to assist users on third-party web apps (tax declarations on steuer.de, health-insurance portal messages, Elster tax-number requests, reading bank transactions), which requires agents to navigate real sites, read their structure, and propose entries for human approval. [ADR 003](../../../docs/decisions/003-browser-control-evolution.md) already decided the MCP surface lives *inside* `services/connection-manager/`; this change implements that decision and refines the safety model so every page mutation is explicitly user-approved.

## What Changes

- **MCP server surface (stdio)** inside `services/connection-manager/`, per ADR 003: a stdio MCP process that *is* the connection manager — it hosts the `ControlServer` (WebSocket for the extension) and the MCP tool surface in one process, driving `dispatchCommand`/`proposeCommand` exactly as the CLI driver does. The WS wire protocol (`packages/types/`) is unchanged; the MCP layer is pure translation. Pi harness integration via `~/.pi/agent/mcp.json` (`command`/`args`, same pattern as existing playwright/neo4j entries). HTTP transport is explicitly out of scope.
- **New MCP tools:**
  - `status` — connection, pairing, and bridged-tab state
  - `navigate` — direct (read-ish); existing challenge-detection behavior unchanged
  - `read-page` — visible page text plus a numbered list of interactive elements (links, buttons, inputs with labels) from the bridged tab; values of password-type fields are redacted
  - `propose-write-field` — proposes entering a value into a field; executes only after the user accepts in the extension popup
  - `propose-select` — proposes a selection (dropdown option, checkbox, radio); executes only after user acceptance
  - `propose-click` — proposes activating a link or button by element index from the last `read-page` snapshot; executes only after user acceptance. Link navigation cannot be reliably distinguished from links that trigger server-side actions, so every click is approval-gated.
  - `propose-submit` — proposes submitting a form or clicking a submit control; executes only after user acceptance
  - `propose-click` — proposes activating a link or button from the last `read-page` snapshot; executes only after user acceptance. Links cannot be reliably classified as "safe navigation" versus "triggers an action", so all clicks require approval
- **BREAKING (MCP-path scope): all mutations become approval-gated.** Today `write-field` executes directly once paired. Under this change, *any* page mutation — text entry, selection, submission, or click on a link/button — flows through the proposal/approval path. Rationale: some sites treat a plain text entry plus an implicit confirm as a submission, and a plain link may silently trigger server-side actions, so no reliable classification of "safe" mutations exists; making every mutation an explicit, audited human decision is both stricter and simpler. An auto-approve policy layer for low-risk actions is a named future possibility — the escape hatch if universal approval becomes too cumbersome in practice — but is not built here.
- **New extension command:** `read-page` execution (text + interactive element extraction with password redaction), exposed over the existing command/result contract.
- **Unchanged:** pairing flow (user pastes the code printed in server logs today; emailed-token activation lifecycle is out of scope), audit logging, challenge detection/pause behavior, CLI and test consumers (ADR 003 boundary 4), dual safety layers' locations (ADR 003 boundary 2).

## Capabilities

### New Capabilities

- `agent-mcp-interface`: The stdio MCP tool surface exposed by the connection manager for agent consumption — tool inventory (status, navigate, read-page direct; propose-write-field, propose-select, propose-click, propose-submit approval-gated), read-only vs. mutation-gated classification, and translation onto the existing WebSocket control protocol without altering it.

### Modified Capabilities

- `browser-action-execution`: The supported command set gains `read-page` (page text + numbered interactive elements, password values redacted); direct `write-field` is superseded on the agent path by approval-gated entry proposals.
- `action-approval`: The proposal flow extends beyond the current action vocabulary to cover field-entry, selection, click, and submission mutations (`propose-write-field`, `propose-select`, `propose-click`, `propose-submit`), each carrying a human-readable description shown in the popup before the user decides.
- `safety-controls`: The blanket "no auto-submit" refusal is refined to "no unapproved mutation": submissions remain human-approved rather than categorically refused, and *all* mutations (entry, selection, click, submit) require explicit user acceptance via the extension popup before execution.

## Impact

- **Code:** new MCP server module under `services/connection-manager/`; new `read-page` executor and proposal handling for entry/selection/submit in `packages/browser-extension/background.js`; new message shapes in `packages/types/` (landed atomically with both sides per ADR 003 boundary 3); popup UI extended to render entry/selection proposals.
- **Dependencies:** an MCP SDK package added to `services/connection-manager/`.
- **Tests:** existing tests keep passing (ADR 003 boundary 4) except where the spec deliberately changes behaviour (direct mutations refused; an accepted `write-field` now reports `{ written: true }`); new tests per tool and for the MCP adapter against a mock paired client.
- **Documentation:** `docs/browser-control.md` and `docs/architecture.md` will describe a stale safety model ("no auto-submit", direct write-field) after this lands — flagged for the archive-time vault sync gate, not edited by this change.
- **ADRs:** no ADR needs updating — ADR 003's decision and boundaries are followed as-is. The approval-first refinement is recorded in the delta specs; if it later proves structural, an ADR can capture the auto-approve policy direction then.
- **Out of scope:** HTTP/streamable-HTTP transport, emailed pairing-token activation lifecycle, auto-approve policies, session management, knowledge MCP.
