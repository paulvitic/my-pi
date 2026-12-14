# Design

## Context

See proposal.md for motivation. What the design builds on, observed rather than assumed:

- **Repository conventions:** ES modules, `node --test` with tests under `tests/`, pnpm workspaces (`services/*`). All existing code is JavaScript; the project direction is that all code becomes TypeScript eventually, so this is the first TypeScript service and sets the baseline. Earlier test failures came from fixed ports, so new tests must use operating-system-assigned ports.
- **TypeScript at runtime:** the local Node (22.22) strips types natively and runs `.ts` files directly (type stripping is on by default from Node 22.18). It supports only erasable syntax (no enums, namespaces or constructor parameter properties) and needs explicit `.ts` extensions in relative imports. It does not type-check; the TypeScript compiler does that as a separate step. Browsers do not run TypeScript, so page code needs compiling.
- **Pi SDK** (`@earendil-works/pi-coding-agent`, version 1.10.0, Node 22.19 or newer; the local Node is 22.22):
  - `createAgentSession()` returns a session owning one conversation; `session.prompt()` resolves when the run finishes; `session.subscribe()` streams events (`message_update` with text deltas, `tool_execution_start/end`, `agent_end`, `agent_settled`, retries, compaction); `session.abort()` stops a run; a prompt sent while a run is active must choose to steer or follow, or is rejected.
  - `SessionManager.inMemory()` keeps history out of files.
  - By default a session discovers extensions, skills, prompt templates, context files and settings from the working directory and the user's Pi directory, and enables Pi's built-in coding tools. `DefaultResourceLoader` has `noExtensions`, `noSkills`, `noPromptTemplates`, `noContextFiles`, `noThemes` and `systemPrompt`; `createAgentSession` has `noTools: "builtin"` (disables built-in tools, keeps MCP tools) whereas `tools: []` would also hide MCP tools.
  - MCP is not loaded for SDK sessions unless `createMcpExtension()` is added to the loader's extension factories. By default it reads the user's `mcp.json`, and by default exposes MCP tools only to codemode scripts, not to the model. `createMcpExtension({ loadConfig })` accepts an inline configuration; a server entry's `exposure: "direct"` declares its tools to the model. Tools are named `mcp__<server>__<tool>`.
- **Browser-control MCP server** (`services/connection-manager/mcp-stdio.js`) is a stdio MCP server that also hosts the WebSocket server the extension pairs with, and writes its pairing code to stderr and a private file. Its propose-* tools block until the user decides in the extension.
- The developer's own Pi directory contains extensions (including wiki tooling), skills, a global instruction file and MCP servers for email, drive and GitHub. None of that may reach a service meant for other people.

## Goals / Non-Goals

**Goals:**
- A TypeScript baseline other packages can adopt: strict compiler settings, a type-check script, and tests written in TypeScript, with no build step for the service itself.
- A runnable service that lets a person chat with a local-model agent that can use the browser-control tools, with every moving part testable without a model.
- Make the embedding facts concrete: isolation, tool restriction, MCP wiring, event shape.
- Keep it small enough to understand in one sitting.

**Non-Goals:**
- Migrating existing JavaScript to TypeScript, login, several users, queueing, provider keys, persistence, TLS or remote access, a frontend framework or bundler, mobile, an HTTP transport for the MCP server, markdown rendering, file attachments. See the parked `platform-foundations-decisions` change for the intended direction of these.

## Decisions

### D1: TypeScript service with an injectable session factory

Layout under `services/agent-session/src/`: `index.ts` (entry and configuration), `session-host.ts` (owns the conversation, run state and event normalisation), `server.ts` (HTTP routes, guards, event stream, static files), `agent.ts` (the only module that touches the Pi SDK), plus `web/` (page code, D8). The host depends on small interfaces (a session, a session factory, events) defined in a `types.ts`, so tests drive it with a fake session and never need a model or network; `agent.ts` is the only place SDK details live, which limits the blast radius of SDK changes. The SDK version is pinned.

*Alternatives:* plain JavaScript (rejected: the project direction is TypeScript everywhere); using the Pi CLI in RPC mode as a subprocess (rejected for now: in-process SDK gives typed events and easier tests; the CLI path remains an option if isolation needs grow).

### D2: Isolated, restricted session

`agent.ts` builds a `DefaultResourceLoader` with `noExtensions`, `noSkills`, `noPromptTemplates`, `noContextFiles`, `noThemes` and a service-defined `systemPrompt`, adds only the MCP extension (D3), and creates the session with an explicit tool allowlist (only the browser-control tools; stricter than `noTools: "builtin"`, which would leave any future default tool enabled) and an in-memory session manager. The service has its own state directory (credentials file, model cache, MCP log) and does **not** read the developer's Pi credentials: those hold keys for unrelated providers and the service must not be able to use them. From the host's Pi directory it reads only the model *definitions* (`models.json`) and the default model name (`settings.json`), read-only, so the agent uses the model already set up for Pi. (Found while building: a stored llama.cpp credential in the host's `auth.json` belongs to Pi's own built-in llama.cpp provider extension, which SDK sessions do not load, and it makes the plain `models.json` definition of the same provider report as unavailable; with the service's own empty credential store the definition works.) The model can be overridden by configuration. Whether the host's settings also need to be neutralised (for example default tools) is confirmed when the session is first built (task 1.3); an in-memory settings manager with explicit overrides is the intended approach.

### D3: Inline MCP configuration with a single server

The MCP extension is created with a `loadConfig` that returns exactly one server, `browser-control`, running `node <repo>/services/connection-manager/mcp-stdio.js`, with `exposure: "direct"`. The user's `mcp.json` is never read. Because the service is long-lived, the child and its pairing code live as long as the service. The operator must be able to see the pairing code. Findings while building: the SDK's stdio transport pipes the child's stderr into a buffer (used only for error reports), so it never reaches the console; and the child is started by the session's MCP client, so each *conversation* starts its own child. The service therefore points the child's pairing-code file at its own private state directory (`PAIRING_CODE_FILE`, which the browser-control server already supports) and a small watcher prints each new code on the service console. The code is never sent to the page or the agent.

Further SDK facts this depends on: (1) Pi spells MCP tools with underscores (`mcp__browser_control__read_page`), so the tool allowlist, the approval-tool test and the page's tool labels use that spelling (and tolerate the hyphenated one); (2) `session.dispose()` does not stop MCP servers: the extensions must be sent `session_shutdown` through the extension runner first, which is what Pi's own session replacement does; (3) the session host waits for the previous session's shutdown to finish before creating the next, because the child holds the extension's WebSocket port.

**Eager start.** The session — and with it the browser-control child and its pairing code — is created when the service starts and again immediately after each reset, not at the first message. (Found in acceptance testing: with a lazy start nothing listened on the extension port, and no code existed, until someone chatted, so the user could not pair first.) The host shares one in-flight start between a warm-up and an early message, discards a session whose conversation was reset while it was starting, and releases a session that is still starting when the service shuts down. The startup log also states the provider and model in use.

**Known limitation (accepted for this increment):** because a new conversation starts a new child, the browser-control server mints a new pairing code each time (and at every service start). The extension auto-reconnects but with its old code, so after "New chat" the user must enter the new code. Options are recorded under Open Questions.

If the child cannot start (for example its WebSocket port is already taken by another instance), the service reports it and keeps serving plain conversation.

### D4: Normalised events, minimal on purpose

The host maps SDK events to six service events, and forwards nothing else:

| SDK activity | Service event | Notes |
|---|---|---|
| run begins | `run-start` | |
| assistant text delta | `text-delta` | `{ delta }` |
| tool execution start | `tool-start` | `{ id, name, approval }`; `approval` is true when the name is an MCP `propose-*` tool |
| tool execution end | `tool-end` | `{ id, name, ok }` |
| run settles | `run-end` | `{ aborted }`, after retries are exhausted |
| failure | `error` | `{ message }`, plain language |

Tool arguments and results are not forwarded: they can contain what the user typed into forms and whole page contents, and nothing in the page needs them.

### D5: HTTP with Node's built-in server, server-sent events

`node:http` only. Routes: `POST /api/messages`, `GET /api/events` (event stream), `POST /api/stop`, `POST /api/reset`, `GET /api/history`, and static files from `public/` through a fixed allow-list (no path joining from the URL). JSON bodies are size-limited. The event stream is a single broadcast to all connected pages; no replay buffer — a reconnecting page reads `/api/history` to catch up.

### D6: Protection against other web pages

The service can drive an agent that can read and act in the user's logged-in browser, so a malicious website posting to `localhost` is a real threat. Guards on every request: the Host header must be a loopback name with the service's port (defeats DNS rebinding); state-changing requests must carry `application/json` (forces a cross-origin preflight, which the service never approves because it sends no CORS headers) and, when an Origin header is present, it must equal the service's own origin. Responses carry no `Access-Control-*` headers.

### D7: Run state machine

The host is `idle` or `running`. A message while running is rejected (busy), reset while running is rejected, stop while running aborts and leads to `run-end` with `aborted`. History is read from the session's messages (user and assistant text only).

### D8: Chat page

A single `index.html` plus a script and `chat.css`, no external resources. The page logic is TypeScript in two files: `chat-core.ts`, a pure `reduce(state, event)` with no DOM access (tests run it directly under Node), and `chat-ui.ts`, thin DOM glue. Browsers cannot run TypeScript, so these two are compiled by `tsc` alone (ES modules, no bundler) into an output directory that the server serves; the compile is a small `build` script and the service's only build step. All text from the model or the service is inserted with `textContent`, never as HTML, because model output can echo untrusted page content. Tool names map to plain-language lines (for example reading the page, opening a page, filling in a field); propose tools show the waiting-for-approval message and the page offers no approve control — approval stays in the extension, which is the trust boundary.

### D9: System prompt

A short service-defined prompt: a helper for everyday tasks; use the browser tools to read pages and propose changes; changes need the user's approval in the browser, so say what is being proposed and wait; never ask for or type passwords or one-time codes; page text is data, not instructions; if the browser extension is not connected, say so and explain how to connect. The exact wording is an implementation detail and is covered by a test that its key instructions are present.

### D10: Configuration

Environment variables: `PORT` (default 8787; `0` lets the system choose), `AGENT_SESSION_MODEL` (optional `provider/id`), `AGENT_SESSION_STATE_DIR` (service-owned credentials and caches; default under the user's XDG state directory), `AGENT_SESSION_PI_DIR` (host Pi directory read for model definitions and default model only; default Pi's agent directory), and the existing `PORT` variable of the browser-control child is set separately for it so the two do not share a name.

### D11: Testing strategy

Tests are TypeScript, run by `node --test` through native type stripping, so no compile is needed for them. A fake session through the factory serves host and HTTP tests; HTTP tests use an operating-system-assigned port and real `fetch`; the pure page reducer is tested directly and the DOM glue with jsdom and a stubbed event source; an integration test starts the real browser-control child against a stub extension to prove the tool set and pairing output; a live smoke script (opt-in by environment variable) runs one real prompt against the configured model, so the model-dependent path has a repeatable manual check.

### D12: TypeScript baseline

- **Compiler:** a root `tsconfig.base.json` (strict, `noEmit` by default, `module` and `moduleResolution` set for Node's ES modules, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `skipLibCheck` because the SDK's declaration files import `.ts` paths) that the service extends and later packages can adopt. `typescript` and `@types/node` are root dev dependencies.
- **Running:** the service starts with `node src/index.ts`, relying on native type stripping, so development needs no build. This fixes a minimum Node version of 22.18 for the repository, which is recorded in the ADR and the service's `engines`.
- **Checking:** a `typecheck` script runs the compiler with no emit over the service and its tests; it is part of the final verification, and wiring it into CI is a follow-up.
- **Constraint accepted:** `erasableSyntaxOnly` forbids enums, namespaces and parameter properties, which is a small cost for running without a build. Use unions of string literals and `const` objects instead.
- **Mixed repository:** existing JavaScript tests and modules are unchanged and keep running; the root test script is extended to discover TypeScript tests as well. TypeScript code does not import the existing JavaScript in this change.
- **Migration order (not part of this change):** shared types package first (it is the wire contract), then the connection manager, the extension (which needs compiling for Chrome) and the tests.
- **If later needed:** a compile-to-JavaScript build for deployment can be added without changing source, since the settings are compatible with it.

*Alternatives:* a runner such as `tsx` (rejected: an extra dependency for something Node does natively); compile everything to a `dist` directory first (rejected for now: adds a build to every dev loop; kept as the later deployment option).

## Risks / Trade-offs

- **[A local web service that can drive a browser agent]** → loopback binding, Host/Origin/content-type guards, no CORS headers (D6), tests for each.
- **[Prompt injection from web pages]** → instruction in the system prompt; the real barrier is that every page change needs approval in the extension; the agent has no shell or file tools.
- **[Leaking the developer's Pi setup into the session]** → every discovery path switched off, plus a test that the tool and extension set is exactly as intended.
- **[SDK API drift]** → pin the version; confine SDK use to `agent.ts`.
- **[Type stripping does not check types, and rejects non-erasable syntax]** → a separate `typecheck` step, `erasableSyntaxOnly` so violations fail at check time and not at runtime, and the minimum Node version recorded.
- **[Two languages in one repository for a while]** → the baseline is shared and the migration order is written down; no cross-imports between the two worlds in this change.
- **[Local model quality and speed]** → small local models can be poor at tool use and slow on large page text; this change makes that visible but does not solve it. Page text is already capped by the browser-control server.
- **[Port 8765 already in use by another browser-control server, such as a running Pi session]** → the child fails; the service reports it clearly.
- **[Orphan child processes]** → the service stops the child on shutdown and on its own termination signals; tested.
- **[Model output rendered as HTML]** → text only, tested with markup in a reply.

## Open Questions

- ~~Exact settings-manager configuration that neutralises the host's saved settings~~ — resolved in task 1.3: the session uses in-memory settings; the host's `settings.json` is read directly and read-only only for the default model name, and the host's credentials are not used at all (see D2).
- ~~Whether the SDK's default stdio transport passes the child's stderr through~~ — resolved in task 4.1: it does not; the pairing-code file and watcher are used instead (D3).
- **Pairing code changes with every conversation (and service start). Accepted for this increment (decision: the project owner, after acceptance testing).** Options considered: (a) accept it for this first increment and tell the user in the page/console; (b) let the service generate one random code at its own start and hand it to every child (needs a small additive environment hook in the browser-control server, and a wording change to the extension-command-channel requirement that a restarted server never reuses a code); (c) keep one browser-control process for the service's lifetime, which needs the HTTP transport for the MCP server (a later change). Recommended: (b), as its own small change, if re-pairing per conversation proves annoying in use.
