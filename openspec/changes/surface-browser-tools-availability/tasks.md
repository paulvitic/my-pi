# Tasks

## 1. Confirm the cause

- [x] 1.1 Reproduce: start a standalone `pnpm dev:server`, then start the agent-session service and open a conversation. Confirm the agent has no browser tools and note the console output. If the cause differs, pause and update the artifacts.

## 2. Connection-manager

- [ ] 2.1 Handle `EADDRINUSE` on the WebSocket server in `services/connection-manager/`: print one plain message naming the port and likely cause, exit with status 1. Add a test that starts two instances.

## 3. Agent-session service

- [ ] 3.1 Add a port probe before spawning the browser-control child and a clear console message naming the port and likely cause (design D2). Add a unit test with a held port.
- [ ] 3.2 Add a structured tool-availability field to the session and emit a status event when a conversation starts (design D3). Update `types.ts`, `agent.ts`, `session-host.ts` and their tests.
- [ ] 3.3 Let `composeSystemPrompt` accept runtime state and append a "browser tools not available" section when tools are down (design D4). Test both states in `tests/agent-session-prompt.test.ts`; existing assertions must still pass.

## 4. Chat page

- [ ] 4.1 Show a plain-language notice in the chat web UI when the status event says the browser tools are unavailable. Add or extend a UI test.

## 5. Docs and verification

- [ ] 5.1 Update `docs/troubleshooting.md` and `docs/quick-start.md` using the okf-knowledge skill: the service starts its own browser-control server, and a standalone one must not run at the same time.
- [ ] 5.2 Run `pnpm typecheck` and `pnpm test`. Manually repeat the UAT: port conflict shows the notice and an honest agent; a clean start shows tools working.
