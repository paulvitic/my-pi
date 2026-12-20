# Proposal

> **First draft** of ADR 006 D11 ("always-on connection manager with browser-control sessions"), written while the context from the per-user sessions work is fresh. Open Questions in design.md need decisions before this is applied.

## Why

The agent session service now gives each signed-in user their own conversation, but the browser tools cannot follow. The connection manager is single-tenant by construction:

- **One port, one code, one global state.** It listens on a fixed WebSocket port the extension is pinned to (8765), has a single pairing code, and keeps pending commands, pending proposals and the audit log in global maps with no user or session identifier.
- **A child process per conversation.** The agent session starts a browser-control server over stdio for each conversation. The next conversation needs a new server, hence a new pairing code after every "New chat". A second user's server cannot start because the port is taken.
- **So only one conversation at a time can have browser tools.** `add-per-user-agent-sessions` and `surface-browser-tools-availability` made that visible and honest ("another program is using the browser"), but it is a stopgap.
- **The pairing code is on the service console**, not in the web app, and the connection has proven fragile in use (drops between a status check and a page read, and while an approval waited), with no session resume.
- ADR 006 D7 (pairing through the web app, configurable server URL) cannot be built on this shape either.

D11 is the structural fix: make the connection manager its own long-lived service that routes by **browser-control session**, one per user.

## What Changes

- **Connection manager becomes an always-on service** (HTTP and WebSocket) with a session registry. It no longer starts per conversation.
- **A browser-control session is an explicit object:** it belongs to one authenticated user, is requested by that user's agent session, and has its own one-time, short-lived **pairing code**. Pairing an extension binds that extension's connection to the session.
- **Routing, not one shared socket.** Each extension keeps its own WebSocket; the server maps session to connection. Commands, proposals, results, the pending-proposal limit, timeouts and the audit log are per session and carry the user.
- **The agent reaches its session over MCP on Streamable HTTP** with a session-scoped bearer token, instead of a stdio child per conversation. The tools stay the same.
- **Session lifetime is separate from conversation lifetime.** A user keeps one browser session across chats ("New chat" no longer changes the code). A session ends on explicit close, idle timeout, or user sign-out; a dropped extension connection can resume within a grace period.
- **The pairing code reaches the user through the web app**, not the console and never through the model. The agent learns only whether the session is pending, paired or disconnected.
- **Extension:** configurable server URL (ADR 006 D7), reconnect-and-resume so a suspended background worker or a brief drop does not unpair.
- **The browser lease stopgap goes away:** every user's conversation can have browser tools at once.

### Non-Goals

- TLS, domain and remote exposure (ADR 005); the first version listens on loopback like the rest. The design must not block it.
- Extension distribution to non-technical users (store listing), and handing the code to the extension from the web app (D7's later step); typing the code stays.
- Changing what needs approval, the approval semantics, or the improvements tracked in `improve-extension-approval-ux`.
- Identity or session-token changes in `packages/identity`.
- A rewrite of the extension protocol: pair, command, propose and result stay, with a session scope added.

## Capabilities

### New Capabilities

- `browser-control-sessions`: the session object, its one-time pairing code, per-session routing and isolation, resume, lifetime, and what the agent and the web app may learn about it.

### Modified Capabilities

- `extension-command-channel`: pairing is against a session's one-time code (no per-startup code); the extension reconnects and resumes.
- `agent-mcp-interface`: the MCP surface is served over Streamable HTTP with a session-scoped token (stdio remains for standalone Pi use).
- `agent-session-runtime`: the service requests a browser-control session and connects to it, instead of starting a child process; the pairing code is shown by the chat page.
- (Still to draft, listed in tasks: `action-audit-log` attribution to session and user, `browser-action-execution` per-session pending limits, `chat-http-api` and `chat-web-ui` for showing the code and session state.)

## Impact

- **Code:** `services/connection-manager/` (session registry, HTTP surface, per-session state; likely the TypeScript migration of ADR 004, see Open Questions), `packages/browser-extension/` (server URL setting, reconnect and resume, keep-alive), `services/agent-session/` (a client for the session API, HTTP MCP server definition with a bearer header, removal of the stdio child, port probe and the single-holder behaviour), chat page (pairing panel and state).
- **Operations:** one more long-running process to start (or a documented way to start both). Documented in the quick-start.
- **Docs:** ADR 006 D11 status moves from proposed to built (and D7 progress), ADR 003 note (MCP surface now also over HTTP), architecture, runbooks, troubleshooting (the busy-port cases mostly disappear).
- **Related changes:** supersedes the interim "one conversation at a time has the browser tools" behaviour of `add-per-user-agent-sessions`; `improve-extension-approval-ux` (connection-drop notes) should land after or alongside the resume work.
- **Breaking:** the extension must point at the connection manager (default loopback URL unchanged) and pairing codes are per session; standalone stdio use keeps a single implicit session.
