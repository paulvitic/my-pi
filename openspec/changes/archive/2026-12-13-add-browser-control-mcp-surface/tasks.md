# Tasks

## 1. Wire protocol additions (atomic per ADR 003 boundary 3)

- [x] 1.1 Extend `packages/types/messages.js` with the proposal action vocabulary for mutations (`write-field`, `select-option`/`set-checkbox`, `click`, `submit`) and element-index targeting fields on propose payloads; add a `read-page` command shape and result shape; add a lightweight `status` command/result shape — verify `node --test` on packages/types still passes and the new shapes are exercised by a contract unit test asserting envelope/correlation-ID conventions
- [x] 1.2 Add `@modelcontextprotocol/sdk` as a dependency of `services/connection-manager/` — verify `pnpm install` succeeds and the module resolves via a smoke import in a scratch test

## 2. Extension: read-page executor

- [x] 2.1 Implement the `read-page` command executor in `packages/browser-extension/background.js`: visible body text (trimmed, capped ~20k chars with truncation marker) plus numbered interactive-element list (tag/type, accessible name via aria-label → label[for] → placeholder fallback chain, checked/selected state) — verify with extension-side tests covering a fixture page with links, buttons, labeled inputs, selects, and a password field
- [x] 2.2 Implement password redaction and element-index snapshot storage (snapshot keyed to page URL, invalidated on navigation, loud failure for stale indexes; links listed with href for click proposals) — verify tests assert `[REDACTED]` for password values, presence-only listing, href capture on links, and stale-index error outcome after simulated navigation
- [x] 2.3 Handle read-page failure modes (no bridged tab, closed tab, non-HTML page) with structured outcomes — verify each returns the existing structured-result contract without throwing

## 3. Server: mutation gating and new commands

- [x] 3.1 Add dispatch-level gating in `services/connection-manager/index.js`: direct `command` messages whose action is in the mutation set (`write-field`, `select-option`/`set-checkbox`, `click`, `submit`) are refused unless tied to an accepted proposal; refusal recorded in audit log — verify unit tests cover refusal of each mutation action, audit entry content, and that proposal-tied execution still succeeds
- [x] 3.2 Wire `read-page` and `status` through the server dispatch path (`status` answered from server state without extension round-trip) — verify unit tests cover both happy paths and the no-connected-extension case
- [x] 3.3 Update CLI driver and existing tests to use the proposal path for mutations instead of direct write-field — verify the full existing suite (87 tests) passes with updated mutation assertions

## 4. Extension popup: entry/selection proposals

- [x] 4.1 Extend `packages/browser-extension/popup.js` rendering to display entry, selection, and click proposals with target element identity and full proposed value/option (for clicks: accessible name + href/context) alongside Accept/Reject — verify popup-side tests render a write-field proposal, a select-option proposal, and a click proposal correctly, including expiry behavior
- [x] 4.2 Ensure accepted entry, selection, and click proposals execute against the bridged tab via the existing execute path and return correlated results — verify end-to-end extension tests: propose write-field → accept → page modified; propose click → accept → navigation/click executed; both return correlated results

## 5. MCP surface

- [x] 5.1 Implement `services/connection-manager/mcp-server.js`: `createMcpServer(controlServer)` registering the tools via the official SDK, plus a stdio entry `mcp-stdio.js` that hosts the `ControlServer` in-process, redirects console output to stderr, and prints the pairing code to stderr; tool registration for all seven tools with JSON schemas — verify module starts under a mock harness and lists exactly the seven expected tools
- [x] 5.2 Implement tool-call translation: `status`/`navigate`/`read-page` map to direct commands; `propose-write-field`/`propose-select`/`propose-click`/`propose-submit` map to proposal messages with honest descriptions (target identity + full value; for clicks: accessible name + href) — verify against a mock paired extension client: each tool produces the correct wire message and returns the agent-visible outcome, including reject and timeout paths
- [x] 5.3 Add integration test driving a real MCP client session through the stdio server against a stub extension: status → navigate → read-page → propose-write-field (accept) → verify page-change request reached the stub with correlated IDs — verify the test passes and existing suite stays green
- [x] 5.4 Document Pi harness wiring (`command`/`args` entry for `~/.pi/agent/mcp.json`) in a short section of `docs/browser-control.md` or a new doc — verify the documented command line starts the server and a manual `status` call succeeds

## 6. Integration verification

- [x] 6.1 Full-suite run (`pnpm test` or repo equivalent) green, plus one manual end-to-end pass: start connection manager, pair extension, bridge a tab, exercise read-page and one approved mutation against a local fixture page — record observed outcomes in the change notes

  UAT (2026-12-13, Paul, real Chrome + Pi): paired via the code file, bridged a tab, logged into a tax submission app, navigated it with read-page/propose-click, and approved proposals worked end to end.
