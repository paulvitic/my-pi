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

### D2: Detect a busy port by probing before spawn
The service tries to bind-test the port (listen then close on 127.0.0.1) before spawning the child, to produce a precise message. If the probe passes but tools still fail, fall back to the existing generic warning. A probe is racy but only used for diagnostics, never to decide anything.

### D3: Availability flag on the session, surfaced to the chat page at start
Extend `AgentSessionLike` with a structured availability field (alongside the existing `warning`), and emit it as a session-status event when a conversation starts, rather than only on first message. The chat page renders a notice from it.

### D4: Runtime note appended to the prompt
`composeSystemPrompt` takes an optional runtime-state argument. When tools are down it appends a short "browser tools are not available right now" section before the safety rules. `SYSTEM_PROMPT` stays the default export for the available case. The prompt is already given per session, so no `agent.ts` interface change beyond passing the string.

### D5: Plain EADDRINUSE handler in connection-manager
Catch the WebSocket server `error` event with code `EADDRINUSE`, print one line, exit with status 1.

## Risks / Trade-offs

- [Probe false positives or negatives] → diagnostic only; generic warning remains.
- [Overlap with `define-agent-tools-gateway`] → review that change before applying; adjust if it removes the child-process model.
- [Prompt varies per conversation] → covered by tests for both states.
