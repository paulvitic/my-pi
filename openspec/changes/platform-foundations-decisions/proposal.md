# Proposal

## Why

Browser control and its MCP surface work, but they are single-user and loopback-only: one user, one laptop, a pairing code pasted by hand. The intended product is different: a web-based agent tool that helps **non-technical family members** with daily tasks (knowledge and browser-driven chores), initially on the home network of the machine that also runs the local LLM server, later reachable from outside the house.

Moving from the current shape to that product forces decisions that nothing in the repo records yet. The documentation says so itself: session management and the knowledge service have "no design, spec, or implementation", and the auth model lists user identity, agent identity and authorization as undecided. Several things already built carry single-user assumptions (the connection manager routes to the first paired socket; the audit log is global; the pairing code is copied by hand; the Neo4j MCP in use exposes raw Cypher).

Building the remaining services (session manager on the Pi SDK, knowledge ingestion and search, the web chat frontend) before these decisions are made would bake in guesses. This change records the decisions, marks which are still provisional, and lists the cheap spikes that settle them.

## What Changes

Documentation and planning only: no application code, no capability specs.

- Add three ADRs to the project vault (`docs/decisions/`), written with the `okf-knowledge` skill. They are numbered 005-007 because ADR 004 records TypeScript as the project language (introduced by the `add-agent-session-service` change):
  - **ADR 005: Deployment, domain and network.** LAN first with remote access later; `myhelpers.app` on Cloudflare DNS; TLS by DNS challenge; the tunnel-versus-alternatives privacy trade-off for the remote phase; co-hosting with the inference server versus a separate app host.
  - **ADR 006: Identity, tenancy, browser-control sessions and extension pairing.** Per-user identity for a handful of family users; passkeys with one-time invites; an always-on connection manager that serves many users through explicit, session-scoped browser-control sessions with their own one-time pairing codes; the web app pairing the browser extension; what that means for ADR 003's "reopen" triggers.
  - **ADR 007: Inference routing, provider keys and privacy tiers.** One user at a time on the local model; optional per-user Anthropic provider using the user's own API key; key storage rules; privacy and spend policy.
- Mark each decision **Accepted** or **Proposed, pending spike**, so provisional choices are not read as settled.
- Update the vault index and log; revise the affected "open question" and "future" statements in `docs/auth-model.md` and `docs/architecture.md`.
- Run, or explicitly defer, four spikes whose outcomes promote or revise the proposed decisions (listed in `design.md`).

Out of scope: building any service, the chat frontend, the knowledge service, auth code, mobile support, and the approval-UX change already parked as `improve-extension-approval-ux`.

## Capabilities

### New Capabilities

None. No capability specs change; `skip_specs` applies.

### Modified Capabilities

None.

## Impact

- **Docs:** `docs/decisions/` (three new ADRs), `docs/index.md`, `docs/log.md`, and revisions to `docs/auth-model.md` and `docs/architecture.md`.
- **Code and wire protocol:** none.
- **Status of the surrounding work (2026-12-14):** a single-user agent session service on the Pi SDK with a chat page now exists (`add-agent-session-service`, archived; each conversation starts its own connection-manager process over stdio). It settled some client-side facts used below and left the multi-user questions open.
- **Follow-on work this unblocks:** an HTTP transport and the always-on, session-scoped connection manager (D11; that build change also migrates the connection manager to TypeScript), a per-user knowledge service, a minimal web chat with login and "connect my browser", and the parked popup change.
- **Relationship to existing ADRs:** ADR 003 (convert the connection manager into the MCP service) is re-examined against its own reopen triggers in ADR 006; the expected outcome is that it stands.
