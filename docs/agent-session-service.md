---
type: Runbook
title: "Agent Session Service"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T18:48:12Z }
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

A small local service that hosts one agent conversation per signed-in user, built on the Pi SDK, with a plain chat
page. The agent runs on the model already configured for Pi and can use the browser-control
tools. It is the first step toward the web product; it is deliberately local-only. Written in TypeScript ([ADR 004](/decisions/004-typescript-as-project-language.md)).

## Running it

```bash
pnpm start:agent
```

This builds the page, then starts the service. The chat page is at http://127.0.0.1:8787.

The console states the model in use. A conversation, and its browser tools, start with the user's first
message (and again after "New chat"); then the console prints an extension pairing code:

```
Model: <provider>/<model>
Browser extension pairing code: 1a2b3c4d   (enter it in the extension popup, then choose the tab to use)
```

The pairing code is shown only in this console, never on the chat page and never to the agent.
Open the chat page, send a first message (for example "hello"), then enter the code in the browser extension's popup and
choose the tab. Until the extension is paired the agent tells you so if you ask for something in the browser. See
[Browser Control](/browser-control.md) for loading and pairing the extension.

**Limitation:** every conversation starts its own browser-control process, so the pairing code
changes after "New chat" and with every new conversation; enter the new code each time. (A stable code
needs a small change to the browser-control server; see the change's design notes.)

Only one browser-control server can run at a time, because the extension connects to a fixed port
(8765). **With several people on the service, only one conversation at a time has the browser tools**: the first
conversation that starts keeps them until its owner starts a new chat or the service stops. Another conversation runs
without browser tools and says so on the chat page. Stop any other browser-control process, such as a Pi session using
the browser-control tools or a standalone `pnpm dev:server`, first.

## Configuration

Environment variables, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 8787 | Chat page port on `127.0.0.1` (`0` lets the system choose) |
| `BROWSER_CONTROL_PORT` | 8765 | Port the browser-control server listens on. The extension is currently fixed to 8765, so change this only for tests |
| `AGENT_SESSION_MODEL` | Pi's default model | `provider/model-id` to use instead |
| `AGENT_SESSION_STATE_DIR` | `$XDG_STATE_HOME` or `~/.local/state`, under `my-pi/agent-session` | The service's own credentials and caches |
| `AGENT_SESSION_PI_DIR` | Pi's agent directory | Read only, for model definitions and the default model |
| `ENABLE_SESSION_EXTRAS` | off | `true` registers the [session extras](#session-extras) tools in every conversation (old name `ENABLE_TOOLS_GATEWAY` still works, with a warning, for one release) |
| `SESSION_EXTRAS_CONFIG` | `session-extras.config.yaml` next to the service | The session-extras registry (old name `TOOLS_GATEWAY_CONFIG` and file `tools-gateway.config.yaml` still work, with a warning, for one release) |
| `KNOWLEDGE_URL` | unset | URL of the [Knowledge MCP service](/architecture.md#knowledge-mcp-service) (for example `http://127.0.0.1:8790/mcp`). Unset means no memory tools, with no warning. Needs `ENABLE_SESSION_EXTRAS=true` and identity on |
| `KNOWLEDGE_TOKEN_SECRET` | unset | At least 32 bytes, the same value the knowledge service is started with. The service signs who the conversation's owner is with it. Without it memory is left out and the console says so |
| `CREDENTIAL_ENCRYPTION_KEY` | unset | 32-byte key (base64 or hex) for stored per-user tool credentials; needs identity on |
| `MAX_RUN_MS` | 1200000 (20 minutes) | A run longer than this is stopped, as if the user pressed stop, and the model is released |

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
- **Each signed-in user has their own conversation** (with identity off there is one, for the implicit local user): their
  own history, event stream, stop, new chat and approvals. Nothing crosses between users, and a user who only loads the
  page starts nothing. Conversations are held in memory only; a restart clears them.
- **The local model serves one person at a time.** The inference server cannot run several sessions in parallel, so only
  one run at a time uses it, first come first served. If someone else is using it, your message is not sent and the page
  says who is, for example "Alice is using the local model right now. It can serve one person at a time, so please try
  again in a moment." Nothing is queued. The model is held for the whole run, including time spent waiting for an approval,
  and a run that goes on longer than `MAX_RUN_MS` is stopped automatically. Reading your conversation and starting a new
  chat still work while someone else holds the model. (Users of a paid model with their own key will not be limited this
  way once that exists, [ADR 007](/decisions/007-inference-routing-provider-keys-and-privacy.md).)
- Beyond that there is no queue for the model, no provider keys, no TLS and no remote access. Those belong to later work.

## Session extras

<a id="session-extras"></a>Optional, off by default. With `ENABLE_SESSION_EXTRAS=true` the agent also gets the tools listed in
`services/agent-session/session-extras.config.yaml`. The registry ships empty. There is no gateway or other process of its own: in-process tools
are registered with Pi (`local__<tool>`), and remote services are reached by Pi's own MCP client
(`mcp__<service>__<tool>`). Design: [ADR 009](/decisions/009-session-extras.md).

**Register an in-process tool.** Add an entry under `tools:` (the file's header comment documents every field):

```yaml
tools:
  - name: knowledge_vault_query          # lower_snake_case, unique
    description: Search the knowledge vault.
    inputSchema: { type: object, properties: { query: { type: string } }, required: [query] }
    classification: read-only            # or mutation-gated (asks the user first)
    handler: ./src/session-extras/modules/knowledge-vault.ts#queryVault
```

A handler is `async (params, context) => string | { text }`; `context.userId` and `context.credentials` come from the
service, never from the agent. Throw to report a failure.

**Add a remote service.** Add an entry under `services:`; the service must speak MCP over Streamable HTTP.

```yaml
services:
  - name: github
    url: http://127.0.0.1:3002/mcp
    timeoutMs: 30000                     # default 30000
    credentialType: github_pat           # optional: the owner's token is sent as a bearer header
    readOnlyTools: [search_code]         # every OTHER tool of this service asks for approval first
```

A service that is down does not stop anything: the agent gets an error for that call, and the console warns when a
conversation starts. Start a **new chat** to pick up any config change; the file is read when a conversation starts. An
invalid entry stops all session-extras tools from loading in that conversation and is printed on the console; chat and browser
tools still work.

**Approvals.** A mutation-gated tool, in-process or remote, shows an approve/reject card in the chat page and runs only
if the conversation's owner approves. Remote tools are gated unless listed in `readOnlyTools`. Optional wording:
`approval: { description: "Create branch {branch}", hint: "...", timeoutMs: 300000 }` on a tool, or `approvals:` per tool name
on a service. Rejection or no decision in 5 minutes means the tool does not run.

**Longer approval text.** `details:` on an approval is a template like `description`, shown in full in a scrollable block on the
card (values are not shortened). The memory entry uses it so the owner reads the whole page before approving a save.

**Telling a service who the owner is.** Instead of `credentialType:`, a service can use
`identityToken: { audience: knowledge, secretEnv: KNOWLEDGE_TOKEN_SECRET }`: when the conversation's session is built the
service mints a short-lived signed token (default 8 hours, `ttlMs:` to change) naming the owner, sent as
`Authorization: Bearer ...`. The secret is read from the environment variable named in `secretEnv`, never from the file.
A service can name its URL with `urlEnv:` (an environment variable); when that is unset the service is not configured. If the
owner is unknown or the secret is missing or short, the service is left out and the console says why. If the token
expires during a long conversation, the agent is told to ask the user to start a new chat.

**Memory.** The shipped config has a `knowledge` entry that is active when `KNOWLEDGE_URL` is set. `kb_read`, `kb_search` and
`kb_list` run freely; `kb_write`, `kb_deprecate` and `kb_delete` always show a card with the page path and the full text
(or the permanent-delete warning) and change nothing unless the owner approves. To try it:

```
docker compose -f docker-compose.dev.yml up -d neo4j postgres
export KNOWLEDGE_TOKEN_SECRET=$(openssl rand -base64 48)
pnpm start:knowledge                                   # port 8790, loopback only
KNOWLEDGE_URL=http://127.0.0.1:8790/mcp ENABLE_SESSION_EXTRAS=true IDENTITY_ENABLED=true pnpm start:agent
```

**Credentials.** Needs `IDENTITY_ENABLED=true` and `CREDENTIAL_ENCRYPTION_KEY` (`openssl rand -base64 32`); table
`user_credentials` comes from `pnpm migrate:identity`. An in-process tool with `credentialType:` receives the owner's
credential in `context.credentials`; a service with `credentialType:` receives it as `Authorization: Bearer ...`, resolved
**when the conversation's session is built**. Limits: the owner must be known then (after "New chat", not for the first
conversation after a service start), the token is not refreshed inside a conversation, and otherwise the service is left
out and the console says why. **There is no user-facing way to connect an account yet**: credentials can only be stored
through `PostgresCredentialStore` in code, so that flow is for a later change.

**Rotating the key.** There is no rotation command. Set the new key and delete the old rows
(`DELETE FROM user_credentials;`); users reconnect their accounts. Old rows cannot be read with a new key, and nothing is
silently re-encrypted.

**Try it with the mock backend** (development only):

```bash
node tests/helpers/run-mock-mcp-server.ts 3901
ENABLE_SESSION_EXTRAS=true SESSION_EXTRAS_CONFIG=services/agent-session/session-extras.config.mock.yaml pnpm start:agent
```

Ask the assistant to search for something: it calls `mcp__mock__mock_search` and quotes the canned results. Stop the mock
and ask again to see the graceful error; restart it and the next call works.

**Troubleshooting.**

| Symptom | Likely cause |
|---|---|
| Console: `... lower_snake_case / handler file not found / valid http(s) "url"` | A registry entry is wrong; the message names the tool or service. Fix it and start a new chat |
| Console: `CREDENTIAL_ENCRYPTION_KEY must decode to 32 bytes` at start-up | Key has the wrong length; regenerate with `openssl rand -base64 32` |
| Console: `service "x" ... is left out of this conversation` | It needs a credential and the owner is unknown or has not connected one |
| Agent says "You have not connected your ... account yet" | No stored credential for that user and type (in-process tool) |
| Agent says a tool is unavailable / timed out | The remote service is down or slow; check its URL and `timeoutMs` |
| A read-only-looking remote tool keeps asking for approval | It is not listed in the service's `readOnlyTools` |
| Approval card never appears | Session extras not enabled, or the page is not signed in as the conversation's owner |

## Checks

All tests (none needs a model):

```bash
pnpm test
```

Type check of the service, page and tests:

```bash
pnpm typecheck
```

One real prompt to the configured model:

```bash
AGENT_SESSION_LIVE=1 pnpm smoke:agent
```

The same with the browser tools:

```bash
AGENT_SESSION_LIVE=1 SMOKE_BROWSER=1 pnpm smoke:agent
```

## Related

- [Browser Control](/browser-control.md) — the extension and the browser-control server
- [Architecture Overview](/architecture.md)
- [ADR 003](/decisions/003-browser-control-evolution.md) — the browser-control server stays the MCP service
- [ADR 009](/decisions/009-session-extras.md) — session extras (formerly the tools gateway, ADR 008)
