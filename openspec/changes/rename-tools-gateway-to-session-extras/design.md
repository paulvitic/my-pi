# Design

## Context

ADR 008 settled that there is no gateway layer. What shipped is ~800 lines in `services/agent-session/src/tools-gateway/` that configure each conversation's Pi session. Only naming is wrong.

## Decisions

### D1: Name it "session extras"
The code already uses `SessionExtras` (`agent.ts`) and `createGatewayExtras`. Adopting it makes the folder, config, env var and spec match the type. Alternatives: `session-overlay` (new term, no code anchor), `agent-tools` (hides approval and credentials), keep `tools-gateway` (the problem).

### D2: In-process tool prefix `local__`
It contrasts with `mcp__<service>__` (remote) and says where the tool runs. No alias, because conversations are not persisted and the prefix is only in the live tool list and the allowlist. Open to a different prefix before implementation; it only appears in `GATEWAY_TOOL_PREFIX` (becomes `LOCAL_TOOL_PREFIX`), the approval-gate lookup, the allowlist and tests.

### D3: Deprecation fallback for operator settings only
`ENABLE_SESSION_EXTRAS` / `SESSION_EXTRAS_CONFIG` win; if absent, the old `ENABLE_TOOLS_GATEWAY` / `TOOLS_GATEWAY_CONFIG` are read and a one-line warning logged. The default config path tries `session-extras.config.yaml`, then the old name with a warning. Remove after one release.

### D4: Mechanical rename, then verify
Use `git mv` to keep history; no logic edits. Verification: full test suite passes unchanged apart from names/prefix, and a grep finds no `gateway` identifier outside `openspec/changes/archive/`, `docs/log.md`, the superseded ADR body, the SQL migration comment and the deprecation fallback.

### D5: Docs and spec
Capability moves via ADDED (new `session-extras`) plus REMOVED (all of old `agent-tools-gateway`) deltas. ADR 008 is marked superseded by a new ADR 009 "Session extras" (short: same decision, renamed, with the rename rationale) rather than rewritten, to keep the decision history.

## Risks

- Missed reference breaks a dynamic import or config path: covered by typecheck, tests, the grep check, and the e2e test with the mock config.
- A model prompt or allowlist still names `gateway__*`: the allowlist test and e2e test cover it.
- Open `add-browser-control-sessions` edits the same area: rebase on it, or land this first (it only touches one task line).
