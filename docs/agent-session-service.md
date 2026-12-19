---
type: Runbook
title: "Agent Session Service"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-14T16:00:00Z }
sources:
  - id: service
    resource: ../services/agent-session/src/index.ts
    title: Service entry point and configuration
  - id: agent
    resource: ../services/agent-session/src/agent.ts
    title: The only module that uses the Pi SDK
  - id: server
    resource: ../services/agent-session/src/server.ts
    title: HTTP interface and request guards
---

# Agent Session Service

A small local service that hosts one agent conversation, built on the Pi SDK, with a plain chat
page. The agent runs on the model already configured for Pi and can use the browser-control
tools. It is the first step toward the web product; it is deliberately single-user and
local-only. Written in TypeScript ([ADR 004](/decisions/004-typescript-as-project-language.md)).

## Running it

```bash
pnpm start:agent          # builds the page, then starts the service
# Chat page: http://127.0.0.1:8787
```

The console states the model in use and then prints an extension pairing code (the browser tools
start with the service, and again after "New chat"):

```
Model: <provider>/<model>
Browser extension pairing code: 1a2b3c4d   (enter it in the extension popup, then choose the tab to use)
```

The pairing code is shown only in this console, never on the chat page and never to the agent.
Enter it in the browser extension's popup, then choose the tab, then open the chat page. See
[Browser Control](/browser-control.md) for loading and pairing the extension.

**Limitation:** every conversation starts its own browser-control process, so the pairing code
changes after "New chat" and at every service start; enter the new code each time. (A stable code
needs a small change to the browser-control server; see the change's design notes.)

Only one browser-control server can run at a time, because the extension connects to a fixed port
(8765). Stop any other one, such as a Pi session using the browser-control tools, first.

## Configuration

Environment variables, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 8787 | Chat page port on `127.0.0.1` (`0` lets the system choose) |
| `BROWSER_CONTROL_PORT` | 8765 | Port the browser-control server listens on. The extension is currently fixed to 8765, so change this only for tests |
| `AGENT_SESSION_MODEL` | Pi's default model | `provider/model-id` to use instead |
| `AGENT_SESSION_STATE_DIR` | `$XDG_STATE_HOME` or `~/.local/state`, under `my-pi/agent-session` | The service's own credentials and caches |
| `AGENT_SESSION_PI_DIR` | Pi's agent directory | Read only, for model definitions and the default model |

If no usable model is configured, the service refuses to start and says why. If another
browser-control server already holds the extension port (for example a running Pi session), the
browser tools are reported unavailable and plain conversation still works; set
`BROWSER_CONTROL_PORT` to another port.

## What it does and does not do

- The agent has **only** the browser-control tools. It has no shell or file tools, and it does not
  load the developer's Pi extensions, skills, instruction files, MCP servers or stored
  credentials. Reading pages and opening pages happen directly; every change to a page is a
  proposal the user must accept in the extension popup. The chat page says when it is waiting and
  offers no way to approve.
- The agent may open only the site the tab is already on, or sites you allow for the session
  ([Site Access Policy](/browser-control.md#site-access-policy)). When it wants another site, the
  extension lists it and a notification with *Allow for this session* and *Not now* buttons appears;
  click *Allow for this session*, in the notification or the popup, within a minute and the agent
  carries on. If you decline or miss it, the agent says so and waits for you to tell it.
- The service listens on loopback only and rejects requests from other web pages (Host, Origin and
  content-type checks, no cross-origin headers, a content security policy on the page).
- Passkey login is available behind `IDENTITY_ENABLED=true` (off by default): with it on,
  protected endpoints require a bearer token issued through the WebAuthn flow and each run is
  attributed to its authenticated user. See [Identity Service docs](/identity-service.md).
- Conversations are held in memory only; beyond the optional identity login above there is no
  second user, no queue for the model, no provider keys, no TLS and no remote access. Those
  belong to later work.

## Checks

```bash
pnpm test                 # all tests; none needs a model
pnpm typecheck            # TypeScript check of service, page and tests
AGENT_SESSION_LIVE=1 pnpm smoke:agent                  # one real prompt to the configured model
AGENT_SESSION_LIVE=1 SMOKE_BROWSER=1 pnpm smoke:agent  # ... with the browser tools
```

## Related

- [Browser Control](/browser-control.md) — the extension and the browser-control server
- [Architecture Overview](/architecture.md)
- [ADR 003](/decisions/003-browser-control-evolution.md) — the browser-control server stays the MCP service
