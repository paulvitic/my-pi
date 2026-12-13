---
type: Runbook
title: "Browser Control POC"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-13T12:10:00Z }
sources:
  - id: mcp-stdio
    resource: ../services/connection-manager/mcp-stdio.js
    title: Stdio entry for the browser-control MCP server
  - id: mcp-server
    resource: ../services/connection-manager/mcp-server.js
    title: MCP tool surface
---

# Browser Control POC

## Status: ✅ COMPLETE (16/16 tasks)

## What Was Built

A minimal proof-of-concept for controlling a logged-in browser tab via WebSocket commands from a local server, as part of exploring AI agent architectures for web-based tax declarations.

## Architecture Delivered

### Control Server (Node.js)
- WebSocket server bound to loopback (ws://127.0.0.1:8765)
- Pairing handshake with shared-token authentication
- Command dispatch with correlation IDs and timeout handling
- In-memory audit logging (append-only, no persistence)
- Server-side safety controls (refuses submit-like commands)

### Browser Extension (Chrome MV3)
- WebSocket client with automatic reconnection
- Client-side pairing verification
- Command execution in active tab:
  - `navigate`: Navigate to URL
  - `read-field`: Read field value by selector
  - `write-field`: Write value to field by selector
- Safety controls:
  - Refuses submit-like commands
  - Challenge detection (CAPTCHA/OTP) with user notification
- Structured error handling for all failure modes

### Shared Message Types
- Commands: `{ id, name, params }`
- Results: `{ id, outcome, data? }`
- Serialization/deserialization utilities

## Test Coverage

**87 tests passing:**
- Message serialization round-trips
- Server connection tracking
- Pairing handshake validation
- Command dispatch and executor availability
- Extension pairing state management
- Audit log operations
- Safety controls - submit refusal
- Challenge detection heuristics
- Sensitive data handling
- Tab bridging
- Manual pairing flows
- Proposal/approval workflows

## Key Design Decisions Implemented

1. **WebSocket on loopback** (D1): Full-duplex control channel, server independent of browser lifecycle
2. **Correlation IDs** (D2): Typed message contract enabling request/response tracking
3. **Deterministic execution** (D3): No LLM reasoning in POC, pure command plumbing
4. **Dual-layer safety** (D4): Both server and extension refuse dangerous commands
5. **In-memory audit** (D5): Append-only log with no disk persistence
6. **Graceful degradation** (D6): Clear error messages for all failure modes

## Demo Script

Run the end-to-end demonstration:
```bash
node tests/e2e-demo.js
```

This shows:
- Server startup and extension pairing
- Three commands dispatched (navigate, read-field, write-field)
- Results captured with structured outcomes
- Audit log verification

## Loading the Extension for Manual Testing

1. Start the server: `npm run start:server`
2. Open Chrome → `chrome://extensions/`
3. Enable "Developer mode"
4. Click "Load unpacked" → select `packages/browser-extension/`
5. Extension connects automatically and pairs with server

## Running as an MCP Server (for agents)

`services/connection-manager/mcp-stdio.js` is one process holding both ends, as decided in
[ADR 003](/decisions/003-browser-control-evolution.md): the WebSocket server the extension
pairs with, and an MCP tool surface on stdio.[^mcp-stdio] The tool contract (read-only vs.
approval-gated) is specified in the `agent-mcp-interface` capability spec under
`openspec/specs/`; this section only covers how to run it.

**Wire it into Pi** (`~/.pi/agent/mcp.json`, same `command`/`args` shape as the other servers):

```json
"browser-control": {
  "command": "node",
  "args": ["/absolute/path/to/my-pi/services/connection-manager/mcp-stdio.js"],
  "description": "Browser control: read pages, propose approved actions",
  "exposure": "direct"
}
```

Set `"env": { "PORT": "9000" }` to move the WebSocket off the default 8765 (the extension
connects to 8765, so change both together).

**Pairing.** On startup the server generates a fresh random code and writes it to
`$XDG_RUNTIME_DIR/my-pi/pairing-code` (or `~/.cache/my-pi/pairing-code`; override with
`PAIRING_CODE_FILE`), mode 0600, removed on exit — read it with `cat`. It is also printed to
**stderr**, since stdout is the MCP channel and nothing else may be written there. The code
is deliberately never returned by a tool: tool output passes through the agent, which reads
untrusted pages. Enter the code in the extension popup, then select a tab.

**Tools.** `status`, `navigate`, `read-page` run directly. `propose-write-field`,
`propose-select`, `propose-click`, `propose-submit` only *propose*: nothing touches the page
until the user presses Accept in the extension popup, which shows the target element and the
value or link destination derived by the extension itself. Rejections and timeouts are
reported back to the agent as "nothing was changed". Elements are addressed by the numbers
`read-page` returns; they are invalidated by navigation or page changes, so re-read the page
when a proposal fails with `stale-element-index`.

**Smoke test without an agent.** `pnpm start:cli` drives the same server interactively
(`exec read-page`, `propose click {"index":3}`), and `node --test tests/mcp-stdio-integration.test.js`
exercises the real stdio process against a stub extension.

[^mcp-stdio]: `services/connection-manager/mcp-stdio.js`, `mcp-server.js`

## Safety Features Verified

✓ No auto-submit enforced on both layers  
✓ Challenge detection pauses execution and notifies user  
✓ Sensitive data cleared on disconnect  
✓ No persistent storage of credentials or tokens  
✓ All actions logged with outcomes  

## Next Steps (Out of POC Scope)

Per the proposal, future work could include:
- LLM reasoning loop to generate commands dynamically
- Real tax portal integration (with proper security review)
- Persistent encrypted storage for session continuity
- Multi-tab coordination
- Advanced challenge handling strategies

## File Structure

```
services/connection-manager/
  index.js              # Control server
  audit-log.js          # Audit logging
  cli.js                # Interactive CLI driver

packages/browser-extension/
  manifest.json         # Extension manifest
  background.js         # Service worker
  popup.html            # Status popup UI
  popup.js              # Popup script

packages/types/
  messages.js           # Message types and serialization

tests/
  *.test.js             # Comprehensive test suite
  e2e-demo.js           # End-to-end demonstration
```

## Validation

All OpenSpec tasks completed:
- ✅ Project scaffolding
- ✅ Control channel server-side
- ✅ Browser extension client-side
- ✅ Audit logging
- ✅ Safety controls
- ✅ End-to-end demonstration
- ✅ Manual pairing
- ✅ Tab bridging
- ✅ Action approval flow

**Total: 16/16 original tasks + enhancements, 87/87 tests passing**