# Proposal

## Why

Browser control and its MCP surface exist, but the only way to use them is through the Pi terminal application, which is also the only chat interface. The intended product is a web-based assistant for non-technical users. Before any of the larger platform work (login, several users, a queue for the local model, per-user knowledge), the project needs its first real piece of that product: a service of its own that hosts an agent conversation and a chat page to talk to it.

This change is the smallest useful increment toward that. It lets the project test agent interactions end to end — a person types in a browser page, an agent backed by the local model answers, and the agent can use the browser-control tools — without committing to the later decisions. It also exercises the Pi SDK in this repository for the first time, which turns assumptions about embedding Pi (tool restriction, isolation from a developer's personal Pi setup, MCP wiring) into facts.

A side benefit: the service starts the browser-control MCP server as a long-lived child process, so the extension's pairing code stays the same for as long as the service runs, instead of changing with every terminal session.

## What Changes

- New service `services/agent-session/`, written in **TypeScript**, that hosts one in-memory agent conversation using the Pi SDK, for one hard-coded user. This is the first TypeScript code in the repository: the project direction is that all code is eventually TypeScript, so the service sets the TypeScript baseline (compiler configuration, type-check script, how tests and the service run) that later migrations of the existing JavaScript will follow. Migrating existing code is out of scope here.
- The agent runs on the model already configured for Pi, with a service-defined system prompt, with Pi's coding tools (shell, file read/write/edit) disabled, and isolated from the developer's personal Pi extensions, skills, context files and MCP servers. Its only tools are the browser-control MCP tools.
- A small local HTTP API: send a message, stream the run's events, stop a run, read the conversation so far, start a new conversation.
- A single chat page with no framework and no bundler (its TypeScript is compiled with the compiler alone): message list, input, streamed replies, tool activity lines, and a clear "waiting for your approval in the browser" indication while a proposal is pending.
- The service starts the existing browser-control MCP server as a child process and passes its output through, so the operator sees the pairing code.
- Local-only by design: bound to the loopback interface, with checks that reject requests originating from other web pages.

Out of scope, deliberately: migrating the existing JavaScript (connection manager, extension, shared types, tests) to TypeScript, login and multiple users, queueing for the shared model, Anthropic or other provider keys, conversation persistence, TLS and remote access, a frontend framework or bundler, mobile, and an HTTP transport for the MCP server. Those belong to the platform decisions recorded separately (the parked `platform-foundations-decisions` change) and come after this works.

## Capabilities

### New Capabilities

- `agent-session-runtime`: how the service creates and runs the agent conversation — model, system prompt, isolation from the host's Pi setup, the restricted tool set, the browser-control tools, run lifecycle, and the normalised event stream the rest of the service consumes.
- `chat-http-api`: the local HTTP interface — endpoints, event stream format, one-run-at-a-time behaviour, and the protection against requests from other web pages.
- `chat-web-ui`: the static chat page — what a person sees while chatting, including tool activity and the pending-approval indication.

### Modified Capabilities

None.

## Impact

- **Code:** new `services/agent-session/` (server, session host, static page), new tests under `tests/`, new root scripts. No change to `services/connection-manager/`, `packages/browser-extension/`, or the wire protocol.
- **Dependencies:** `@earendil-works/pi-coding-agent` (requires Node 22.19 or newer, which the repository's current Node satisfies); `typescript` and `@types/node` as dev dependencies; jsdom, already a dev dependency, for page tests.
- **Tooling:** a root TypeScript configuration shared by future packages, a `typecheck` script, and test discovery extended to TypeScript tests. Existing JavaScript tests and modules are untouched and keep running.
- **Security:** a local service that can drive an agent which can drive the user's browser is a sensitive target; the loopback binding and cross-origin protection are requirements, not options. The agent reads untrusted web pages, so its instructions treat page content as data.
- **Documentation:** a short runbook in `docs/` (via the `okf-knowledge` skill) and the architecture page, which currently lists the session service as future work, updated at archive time.
- **ADRs:** one new ADR records TypeScript as the project language and the mechanism chosen (see design). ADR 003 stands: the connection manager remains the MCP service, and this service is a client of it. The larger multi-user and deployment decisions are not made here.
