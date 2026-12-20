# Design

## Context

`agent.ts` already waits up to 10 s for the MCP tools (`waitForTools`) and, on failure, sets `warning` and calls `onToolsUnavailable` (console). `session-host.ts` emits that warning as a chat `error` event only on the first message. The system prompt is a fixed string composed at import time (`composeSystemPrompt`). The browser-control child is spawned per conversation and binds the port from `BROWSER_CONTROL_PORT` (default 8765).

## Goals / Non-Goals

**Goals:**
- A user or operator can tell immediately, and in plain words, that the browser tools are down and why.
- The agent does not describe capabilities it cannot use.

**Non-Goals:**
- Changing how tools are wired (the MCP child process stays).
- Supporting a standalone connection-manager shared with the service (see ADR 003 and `define-agent-tools-gateway`).
- Technical password-field guard (separate follow-up).

## Decisions

### D1: Confirm the cause before building
Task 1 reproduces the failure with a standalone server holding 8765. If the cause differs (for example tools fail to register for another reason), pause and revise these artifacts.

### D2: Detect a busy port by probing before the server is started
For each conversation the service bind-tests the browser-control port (listen then close on 127.0.0.1) before starting the browser-control server. If it is busy the server is not started: the conversation begins at once without browser tools (no 10 s wait for tools that cannot appear), and the console names the port and the likely cause. If the probe passes but the tools still fail to appear, the existing wait and generic warning apply. The probe is racy but only diagnostic; the post-start wait remains the authority.

### D3: Availability status on the session, sent to the page when the conversation starts
`AgentSessionLike` gains a structured `toolsStatus` (`available`, plain-language `message`), set whenever browser tools are configured. The host emits a `tools-status` event when the session is created and keeps the latest, and the event stream replays it to a page that connects later. The chat page shows the message as a notice, keeps it across "New chat" until the new conversation reports its own status, and hides it when the tools are up. The old first-message error for a degraded session is no longer sent when a status exists (it would repeat the notice).

### D4: A per-conversation note added to the agent's instructions
The base prompt is fixed when the factory is created, but availability is known only when a conversation's session is built. A small inline extension, created for each session, adds the "browser tools are not available in this conversation" note through Pi's `before_agent_start` hook when the tools are down. `SYSTEM_PROMPT` and `composeSystemPrompt` are unchanged; the note text lives in `system-prompt.ts` (`BROWSER_TOOLS_UNAVAILABLE_NOTE`).

### D5: Plain EADDRINUSE handler in connection-manager
Catch the WebSocket server `error` event with code `EADDRINUSE`, print one line, exit with status 1.

## Risks / Trade-offs

- [Probe false positives or negatives] → diagnostic only; generic warning remains.
- [Overlap with the tools gateway] → none in the end: the gateway ships in-process and through Pi's MCP client; the browser-control child process model is unchanged.
- [Prompt varies per conversation] → covered by tests for both states.
