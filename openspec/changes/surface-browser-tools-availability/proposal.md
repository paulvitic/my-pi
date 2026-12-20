# Proposal

## Why

During UAT of `define-default-agent-foundations`, the user paired the browser extension and selected the chat tab, yet the agent replied that it had no browser tools and could not see the page. The agent was honest, but the product looked broken: the extension showed "connected" while the agent had nothing.

Findings from that session:

- The agent-session service already starts its own browser-control MCP server as a child process on port 8765 (`agent-session-runtime`: "Browser-control tools come from the browser-control MCP server"). No new MCP wiring is missing.
- The tester had also started a standalone connection-manager (`pnpm dev:server`). The second start failed with a raw `EADDRINUSE` stack trace. The tester concluded "it is already running" and paired the extension with the standalone server.
- Most likely cause (to be confirmed first): the standalone server held port 8765, so the service's child could not bind and its tools never registered. The extension was paired with a server the agent is not connected to.
- The only signals were a console warning and a chat error sent on the first message. Nothing told the user, before chatting, that tools were unavailable or why. The agent's capability map still says "what you can do right now", which is wrong whenever the tools are down.

Other UAT notes, out of scope here and kept as follow-ups:

- Guard against typing into password fields technically, not only by prompt.
- The agent's answers contained generic macOS/Windows commands; it has no knowledge of the host (acceptable).

## What Changes

- Confirm the root cause by reproducing it (standalone server holding 8765 while the service starts).
- The connection-manager reports a port-in-use start failure as one plain message naming the port and the likely cause, instead of a stack trace.
- The agent-session service detects a port conflict at startup and logs a clear, actionable message.
- The service exposes whether the browser tools are available, and the chat page shows a notice when they are not, before any message is sent.
- When the tools are unavailable, the agent is told so for that conversation, so it does not present its capability map as currently usable.
- Update `docs/troubleshooting.md` and `docs/quick-start.md` to say that the service starts its own browser-control server and a standalone one must not run at the same time (via the okf-knowledge skill).

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `agent-session-runtime`: tool availability is detected, reported to the chat page at start, and reflected in the agent's instructions.
- `extension-command-channel`: a start failure caused by a busy port is reported in plain language.

## Impact

- **Code**: `services/agent-session/src/` (`agent.ts`, `session-host.ts`, `index.ts`, `system-prompt.ts`), `services/connection-manager/` (listen error handling), the chat web UI notice.
- **Tests**: agent-session runtime and prompt tests; connection-manager start-failure test.
- **Docs**: troubleshooting and quick-start pages in `docs/`.
- **Related**: `define-agent-tools-gateway` also changes how tools reach the agent. Check for overlap before applying.
- **No breaking changes**.
