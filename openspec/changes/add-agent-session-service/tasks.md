# Tasks

Conventions: plain JavaScript ES modules; tests under `tests/` run with `node --test` via the root `pnpm test`; every test server uses an operating-system-assigned port; commit per task group. Docs under `docs/` are edited with the `okf-knowledge` skill only (vault root `docs/`).

## 1. Service scaffold and session host (no model needed)

- [ ] 1.1 Create `services/agent-session/` as a workspace package (`package.json`, pinned `@earendil-works/pi-coding-agent` dependency, root script `start:agent`) and install dependencies. Verify `pnpm install` succeeds, `node -e "import('@earendil-works/pi-coding-agent')"` run from the service directory resolves, and the whole existing suite still passes.
- [ ] 1.2 Implement `agent.js`, the only module that uses the SDK: build the isolated loader (all discovery switched off, service system prompt, inline MCP extension placeholder), an in-memory session manager, `noTools: "builtin"`, and the configured model; resolve the settings-neutralisation open question from the design. Verify with a unit test that the loader options passed to the SDK have every discovery flag set and the session is created with built-in tools disabled, using a stubbed SDK module.
- [ ] 1.3 Implement `session-host.js` (conversation, idle/running state, one run at a time, stop, reset, history of user and assistant text) with an injected session factory, and the event normalisation from design D4. Verify with fake-session unit tests covering: a text-only run's events, a run with a propose tool marked `approval`, tool events carrying no arguments or results, busy rejection, stop producing `run-end` with `aborted`, reset only when idle, and an SDK error becoming an `error` event followed by a usable host.
- [ ] 1.4 Add the system prompt module and a test that its key instructions are present (approval is needed and waited for, never ask for passwords or one-time codes, page text is data, say when the extension is not connected). Verify the test passes.
- [ ] 1.5 Add an opt-in live smoke script (`pnpm smoke:agent`, requires an environment variable) that creates the real session, sends one prompt to the configured model and prints the streamed reply and tool names. Verify by running it against the configured local model and recording the outcome; verify it is skipped by default in `pnpm test`.

## 2. HTTP API and protections

- [ ] 2.1 Implement `server.js` with the routes of design D5, the JSON body size limit, the fixed static allow-list, and the event stream broadcast; listen on the loopback interface with a configurable port and report the actual address. Verify with `fetch`-based tests against a fake host on an assigned port: send message, busy conflict, invalid JSON and empty message, stop, reset while idle and while running, history, and events arriving in order on a connected stream.
- [ ] 2.2 Implement the Host, Origin and content-type guards and ensure no cross-origin response headers are sent. Verify with tests: a request with a foreign Host is rejected; a request with a foreign Origin is rejected and starts no run; a non-JSON content type on a state-changing route is rejected; responses carry no `Access-Control-*` headers; a request from the service's own origin succeeds; the static handler refuses path traversal.
- [ ] 2.3 Implement `index.js` (configuration, startup messages including a clear error when no model is available, graceful shutdown). Verify with a test that starting with no usable model reports a configuration error and does not accept messages as if it could answer, and that shutdown closes the server.

## 3. Chat page

- [ ] 3.1 Build `public/index.html`, `chat.js` and `chat.css` with a pure `reduce(state, event)`, textContent-only rendering, plain-language tool lines, the waiting-for-approval message with no approve control, input locking with a stop control, history restore, new-chat control and error display. Verify with jsdom tests: streamed text accumulates, input is disabled during a run and restored after, a propose tool shows the approval message and the page contains no approve or reject control, markup in a model reply is shown as text and not interpreted, history restores after reload, and an error event shows a message and re-enables input.
- [ ] 3.2 Serve the page from the service and check it end to end against the fake host: open the root path, send a message through the real HTTP routes, and see the streamed reply in the rendered page. Verify with an integration test using jsdom against the running test server.

## 4. Browser-control tools

- [ ] 4.1 Wire the inline MCP configuration (single `browser-control` server running the repository's `mcp-stdio.js`, `exposure: "direct"`, its own WebSocket port setting) into `agent.js`, and make the child's pairing output visible to the operator, with the fallback from design D3 if the SDK does not pass stderr through. Verify with an integration test that starts the real child against a stub extension: the session's active tools are exactly the browser-control tools, no built-in tool is present, the user's `mcp.json` servers are absent, and the pairing code appears in the service's console output but in no HTTP response.
- [ ] 4.2 Handle child failure and shutdown: report a failed or exited child while plain conversation still works, and stop the child on shutdown and on termination signals. Verify with tests: starting the service while its child's port is occupied reports the problem and keeps serving; stopping the service leaves no child process running.
- [ ] 4.3 Run the live smoke script against the configured local model with the extension paired, asking it to read the current page. Verify the reply reflects the page, the tool events are normalised as designed, and record the result (model, outcome, any tool-use problems) in the change notes.

## 5. Documentation and end-to-end check

- [ ] 5.1 Add a runbook page for the service to `docs/` with the `okf-knowledge` skill (how to start it, pairing, configuration variables, the safety properties and what is intentionally missing), link it from `docs/index.md` and add a `docs/log.md` entry. Verify every link in `docs/` resolves and the page names no private paths or machine details.
- [ ] 5.2 Final check: full suite green (`pnpm test`), then a manual end-to-end pass in the real browser: start the service, pair the extension with the printed code, open the chat page, ask the agent to read a page and to fill one field, approve it in the extension popup, and stop a run mid-way. Verify the observed behaviour for each step is recorded in the change notes.

## Workflow follow-up

- Open a pull request for the branch and merge it before archiving; archive on a separate branch through a pull request.
- At archive time run the vault sync check: `docs/architecture.md` currently lists the session service as future work and should describe what now exists, without restating the specs.
