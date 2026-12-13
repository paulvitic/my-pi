# Design

## Context

See proposal.md — Why. Current state per ADR 003 and the codebase:

- `services/connection-manager/index.js` is a single-process WS control server: pairing codes, command dispatch with correlation IDs, a proposal/approval flow, an audit log, and a tab registry. It already speaks the full wire contract in `packages/types/`.
- The extension executes four command families (`navigate`, `write-field`, `read-field`, `select-tab`) plus the proposal trio (`propose`, `approval-response`, `execute`). Its approval popup currently handles a single proposable action type (submit).
- Consumers today are the test suite (87 tests) and a manual CLI driver. Nothing reaches agents.
- ADR 003 fixes four boundaries this design must honor: MCP lives inside connection-manager (no proxy), the extension stays a dumb executor, both safety layers stay where they are, and the wire protocol is frozen except where both sides land atomically in the same change.

The key refinement over what ADR 003 sketched: **every page mutation is approval-gated**, not just submission. Some sites treat plain text entry plus an implicit confirm as a submission, so verb-based classification ("is this safe?") cannot be made trustworthy. Universally gating mutations is strictly safer and removes a whole classification problem.

## Goals / Non-Goals

**Goals:**
- An agent connecting over stdio can list tools, check status, navigate, read a page's structure, and propose mutations — all against the user's logged-in bridged tab.
- Every mutation reaches the page only after an explicit accept in the extension popup, with the proposal showing exactly what will happen.
- Zero changes to the WS wire protocol semantics; CLI and all 87 existing tests keep passing unchanged.
- Each tool independently testable before the next is wired (matches the project's testing discipline).

**Non-Goals:**
- HTTP/streamable transport, emailed pairing lifecycle, auto-approve policies, session management, knowledge MCP (all deferred by proposal/ADR 003).
- Any intelligence about *which* fields to fill or *when* to submit — that reasoning stays with the agent, informed by `read-page` output. The system provides mechanism, not judgment.
Nothing beyond the seven tools listed below (status, navigate, read-page, propose-write-field, propose-select, propose-click, propose-submit). Keyboard shortcuts, file uploads, drag-and-drop, and multi-tab orchestration stay out.

## Decisions

### D1: MCP server lives inside connection-manager as an in-process driver of `ControlServer`

The stdio MCP entry (`services/connection-manager/mcp-server.js` for the tool surface, `mcp-stdio.js` as the process entry) creates the `ControlServer` in the same process — the extension still connects to it over WebSocket as today — and registers MCP tools that call `ControlServer.dispatchCommand` / `proposeCommand` / `getStatus`. This is the same call path the CLI driver already uses, so there is still exactly one dispatch path: audit logging, challenge detection, mutation gating, and proposal handling come for free.

*Why:* ADR 003 boundary 1 ("one process holds both ends") and the actual code: the server has no controller role over WebSocket — the only controllers today are in-process (CLI, tests). *(Revised during apply: the original draft proposed a loopback WS client pairing with the server; that would have required inventing a controller role on the wire, changed `getPairedConnection()` semantics (it returns the first paired socket), and contradicted the frozen-protocol goal.)* Alternative considered: loopback WS client. Rejected for the reasons above.

**stdout is the MCP protocol channel.** The server's `console.log` diagnostics would corrupt it, so the stdio entry redirects `console.log`/`info` to stderr before anything else starts.

### D2: Tool inventory maps onto existing protocol primitives

| MCP tool | Protocol mapping | Approval |
|---|---|---|
| `status` | new lightweight `status` command (server answers from its own state, no extension round-trip needed) | none (read-only) |
| `navigate` | existing `navigate` command | none (read-ish per POC safety model; challenge detection unchanged) |
| `read-page` | new `read-page` command executed by extension | none (read-only) |
| `propose-write-field` | existing `propose` message with action `write-field` + description | popup accept/reject |
| `propose-select` | existing `propose` message with action `select-option` (or `set-checkbox`) + description | popup accept/reject |
| `propose-click` | existing `propose` message with action `click` + element index + description | popup accept/reject |
| `propose-submit` | existing `propose` message with action `submit` + description | popup accept/reject |

The proposal vocabulary (`action` field) is where wire-protocol growth happens — additive message *payload* shapes on the frozen envelope, landed atomically in this change per ADR 003 boundary 3. No new message *types* are needed beyond what already exists (`propose`, `approval-response`, `execute`, `command`, `result`).

*Why:* Reusing the proposal machinery means the popup, audit trail, timeout handling, and correlation-ID discipline all extend naturally to the new mutation types instead of being rebuilt. Alternative considered: separate "draft" primitives for entry. Rejected — it would invent a second approval flow with identical semantics.

### D3: `read-page` returns text + numbered interactive elements; passwords redacted

The extension's `read-page` executor extracts: (a) visible body text, trimmed and bounded (cap at ~20k chars, head-truncated with a marker); (b) a numbered list of interactive elements — `a[href]`, `button`, `input`, `select`, `textarea`, `[contenteditable]` — each with index, tag/type, accessible name (aria-label → label[for] → placeholder → value-as-last-resort for non-password), and current state (checked/selected/value-presence, never raw password values). Password inputs are listed by presence only, value replaced with `[REDACTED]`.

Elements are also addressable by index for subsequent targeted actions: `propose-write-field`, `propose-select`, and `propose-click` accept either a selector or an element index from the last `read-page` snapshot. The snapshot holds live element references, so it lives in the page's isolated world (`window.__myPiSnapshot`, with the page URL), not in the service worker; navigation destroys it and a URL or detached-element mismatch fails loudly ("element index no longer valid — re-read the page") rather than guessing. The service worker keeps only a display summary (index → name/type/href) so the popup can name the target; it is never used for execution.

*Why:* Index-addressability is what lets an agent that can't see CSS selectors fill real forms (steuer.de, TK portal). Redaction rule chosen deliberately: keep structure visible (the agent needs to know a password field exists to avoid clobbering it), hide the secret. Alternative considered: return only a DOM-snapshot JSON tree. Rejected for now — heavier wire shape, and the flat numbered list already matches how agents reference UI elements; can evolve later without breaking the command name.

### D4: Mutation gating enforced at two points (defense in depth, no new layer)

1. **MCP layer** exposes no direct mutation tool — mutations exist only as `propose-*` tools, so an agent cannot even ask for unapproved execution through MCP.
2. **Server dispatch layer** refuses direct `command` messages whose action is in the mutation set (`write-field`, `select-option`, `submit`) unless they arrived via an accepted proposal. This hardens the existing server for CLI/test consumers too and implements the delta spec's "direct dispatch of a mutation refused".

The popup gains rendering for entry/selection proposals (target + value/option preview). Audit entries extend naturally: the description field already exists on proposals; entry/selection proposals just populate it.

*Why:* Enforcement at the MCP surface alone would leave the WS channel open to unapproved mutations from any paired client (including the CLI). Enforcing at dispatch covers every client with one check. The two layers fail independently, consistent with ADR 003's dual-safety posture.

### D5: Pairing for the stdio path is the existing startup code, printed to stderr

The stdio entry starts `ControlServer` (fresh random code per startup, unchanged) and prints the pairing code to **stderr**, since stdout is reserved for MCP. Because the harness spawns this process and may not show its stderr, the code is also written to a private file (`$XDG_RUNTIME_DIR/my-pi/pairing-code`, else `~/.cache/my-pi/pairing-code`, mode 0600, removed on exit; `PAIRING_CODE_FILE` overrides). The user reads it and pastes it into the extension popup as today. The code is deliberately *not* returned by any MCP tool: tool output flows through the agent, which reads untrusted web pages, and the code is the only credential protecting the local WebSocket. The emailed-token lifecycle stays out of scope.

*Why:* Smallest possible diff; the code is already the trust anchor and the paste flow works unchanged.

### D6: SDK choice — official `@modelcontextprotocol/sdk` over hand-rolled JSON-RPC

Use the official TypeScript/JS MCP SDK in `services/connection-manager/` for stdio transport and tool schema registration. Hand-rolling JSON-RPC 2.0 + MCP framing was considered and rejected: it is a well-understood protocol with an official implementation, and maintaining it ourselves buys nothing while adding a dependency-shaped liability of our own making.

## Risks / Trade-offs

- **[Risk] Direct `write-field` refusal breaks existing tests/consumers** → Mitigation: task list sequences test updates with the enforcement change; CLI driver and tests move to the proposal path for mutations in the same change. This is a deliberate, spec'd behavior change (delta specs), not an accident.
- **[Risk] Element-index snapshots go stale between read and propose** → Mitigation: snapshot keyed to page URL + explicit invalidation on navigation; stale index produces a loud failure instructing re-read. Never silently re-resolve.
- **[Risk] Large pages blow up agent context via `read-page`** → Mitigation: text cap with truncation marker; interactive-element list capped (e.g. first 300) with count disclosure so the agent knows to navigate/scope rather than choke.
- **[Trade-off] Every mutation now costs a human click** — slower than direct writes, by design. The auto-approve policy layer (future) is the escape hatch once real usage shows which actions are trustworthy. Accepted cost for v1.
- **[Risk] Proposal descriptions become the user's only safety signal for entry/selection** → Mitigation: descriptions must include target element identity and full proposed value; popup renders both. A description that cannot be made honest is a bug, not a UX gap.
- **[Risk] Pairing code visibility** — the Pi harness may not surface MCP server stderr → Mitigation: the code is also written to a 0600 file (D5); revisit with the emailed-token lifecycle.

## Migration Plan

1. Land wire-protocol additions (`packages/types/`) atomically with both extension and server changes in the same change (ADR 003 boundary 3).
2. Sequence implementation so each step leaves the suite green: types → read-page executor (+tests) → server dispatch gating (+tests, CLI/test updates) → popup rendering → MCP module (+tests with mock paired client) → docs note.
3. Rollback = revert the change; no data migration, no persistent state introduced beyond what already exists.

## Open Questions

- Exact text cap and element-list cap values are tuning knobs to settle during implementation against real pages; they don't affect spec semantics.
