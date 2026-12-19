# Design

## Context

See proposal.md for motivation. Current constraints that shape these decisions:

- The connection manager is single-tenant: `getPairedConnection()` returns the first paired socket, the audit log is one global list, and the server binds loopback only. The extension hard-codes `ws://127.0.0.1:8765`.
- Pairing is a hex code copied by hand, regenerated at every server start; under Pi the MCP server dies with the Pi session, so every session means a new code.
- Pi's SDK (`createAgentSession`) owns a conversation, model and tools; Pi supports stdio and streamable-HTTP MCP servers. Whether credentials can be scoped per SDK session is not yet verified.
- The knowledge tooling in use exposes raw Cypher; fine for one user, unsafe for several.
- The inference server has a single GPU. Page reads are large (up to ~20k characters), so prompt processing of a fresh page is slow relative to generation, and a second user's request can evict the first user's cached context.
- Users are non-technical, on desktop browsers only for now. Mobile is out of scope.

**Learned from the single-user agent session service (built after this change was drafted):** an SDK session can be restricted to a tool allowlist and isolated from the host's extensions, skills, instructions and MCP servers; the service must keep its own credential store, because a stored llama.cpp credential in the host's `auth.json` made the plain model definition unavailable and the host holds keys for unrelated providers; Pi spells MCP tools with underscores; `dispose()` alone does not stop MCP servers; and a per-conversation stdio child means the pairing code changes with every conversation, which motivated D11.

**Status legend** used below: **Accepted** (confirmed by the project owner), **Proposed** (recommended, pending the named spike or confirmation).

## Goals / Non-Goals

**Goals:**
- Record the decisions the product shape forces, with rationale and alternatives, before any service is built.
- Keep every choice compatible with later remote access, so LAN-first does not become LAN-only.
- Make provisional choices visible, each with the cheap test that would settle it.

**Non-Goals:**
- Designing the session service, knowledge service or chat frontend themselves.
- Choosing libraries or implementation detail.
- Mobile clients, multi-household use, and billing.

## Decisions

### D1: LAN first, remote later; design as if remote from day one — Accepted

Initial deployment is the home network; access from outside the house is wanted later. Authentication is required from the first version (no "trusted because on the LAN"), and no component may assume loopback or a fixed address, so remote access is an addition and not a rework.

*Alternatives:* LAN-only with trust-by-network (rejected: bakes in an assumption that fails the moment remote access is added; also weak for a household with guests' devices).

### D2: One real domain with valid TLS — Accepted (domain); Proposed (mechanics)

The app lives under `myhelpers.app`, DNS on Cloudflare. The `.app` TLD is HSTS-preloaded, so HTTPS is mandatory, which matches the intent. Proposed mechanics, pending spike S1: a DNS-only record resolving to the private LAN address; a wildcard certificate issued by DNS challenge with a Cloudflare API token limited to this zone (DNS edit only) so no inbound port is needed; a stable LAN hostname for family devices. Two names (a LAN name now, a tunnel-fronted name later) avoid needing split DNS, which the home router probably cannot provide.

*Why a real hostname:* browsers treat plain-HTTP LAN IPs as insecure contexts, which blocks passkeys and complicates third-party sign-in; Chrome's extension-to-web-page messaging is also expected to need a real hostname, not a bare IP (to be verified in S2).

*Alternatives:* bare IP with HTTP (rejected: insecure context); internal CA (rejected: every family device would have to trust it); vitic.net / vitic.org (kept for family-internal uses, not the product).

### D3: Remote access path — deferred, trade-off recorded

Options when the remote phase starts: a Cloudflare Tunnel (outbound only, works without port forwarding, but Cloudflare terminates TLS and can see page content and chat); an end-to-end encrypted mesh VPN (private, but needs a client on every device, which is hard for non-technical users); port forwarding with own TLS (private, but unavailable on some ISP line types). The privacy cost matters because the local model's selling point is that data stays in the house. Decision deferred; record only that the LAN phase must not preclude any of the three.

### D4: Hosting topology — Open, decide after measurement S4

Co-hosting the app on the inference machine is workable if services are resource-capped and the box is not exposed to the internet; a separate small host for the app and graph database, with the inference machine as a LAN backend, gives separate failure domains and decouples OS upgrades. The deciding data is a measurement, not an opinion: run one realistic browser-control task against the local model and record prompt tokens, wall time, GPU and RAM use.

### D5: Identity — Proposed: passkeys with one-time invite links

For about six users: the owner mints a one-time invite link; the invitee registers a passkey; there is no password and no email service to operate. Lost device means a fresh invite. Passkeys are bound to the parent domain, so they work across the LAN and later remote hostnames. Google sign-in can be added later without changing the model.

*Alternatives:* passwords (weak, support burden); email magic links (needs deliverability setup); a self-hosted identity provider (heavy for six users).

### D6: Tenancy rule — Accepted as a principle; mechanics Proposed

Nothing in the platform may assume a single user. The connection manager routes commands by user, the audit log is per user and visible to that user, and the knowledge store is scoped per user with the scope enforced inside the service, never by trusting the agent or a query it composes. A raw query MCP is not exposed to family users; knowledge access is a narrow tool surface (search, ingest). Whether the graph database separates users by database or by partition depends on the edition in use and is left to the knowledge-service design.

**ADR 003 re-examination:** its reopen triggers include concurrent clients and per-agent isolation. These are now arguably met in spirit, but each user has their own browser, not a shared pool; per-user routing inside the one process is still simpler than a proxy. Proposed outcome: ADR 003 stands, with an addendum recording that it was reconsidered and why.

### D7: Extension pairing via the web app — Proposed, pending spike S2

After login, the web app hands the extension its token using the extension's `externally_connectable` channel, restricted to the app's origin. This replaces the hand-copied code and the previously deferred emailed-token idea. The token it hands over is the one-time pairing code of a browser-control session (D11). The extension's server URL becomes configurable. Distribution to non-technical users (an unlisted store listing, given the extension's broad permissions and the review that implies) is an open item.

### D8: Inference routing — Accepted (shape); Proposed (scheduling)

Each user has a provider setting: the local model, or Anthropic with the user's own API key. Local-model users share one queue and wait their turn; Anthropic users bypass it. Proposed scheduling, pending S4: hold the model per user turn, releasing it if the user takes longer than a timeout to answer an approval, because per-call leasing would evict the cached context and holding through long approvals would leave the GPU idle.

### D9: Provider keys and privacy tiers — Proposed

User-supplied API keys are the most sensitive secret the platform would hold: encrypted at rest, never returned to the browser after entry, never logged, never placed in model context or the audit log; entered only over HTTPS. Alternative to evaluate: keep the key in the user's browser and send it per request so the server holds it only in memory. Each conversation states which provider it uses, because page content leaves the house on the Anthropic path. An optional policy can restrict banking and tax sites to the local model. A per-user spend cap and visible cost counter are required because read-page output is large and agent loops repeat it. API keys, not consumer subscription logins, are the supported path.

### D11: Always-on connection manager with browser-control sessions — Proposed

*Origin:* raised by the project owner while using the first agent session service, where each conversation starts its own connection-manager process (spawned over stdio by the agent's MCP client), so the pairing code changes with every conversation and nothing can be shared between users. The current setup is the single-session special case of this design.

The connection manager runs as its own long-lived service. A **browser-control session** is an explicit object: it belongs to one authenticated user, is requested when that user (and their agent conversation) needs browser control, and gets its own **one-time, short-lived pairing code**. Pairing an extension with the code binds that extension's connection to the session.

- **Routing, not one shared socket.** Each extension keeps its own WebSocket; the server holds a registry mapping session to extension connection. The agent side reaches the same sessions over MCP on streamable HTTP, with a session-scoped bearer token, instead of a stdio child per conversation. Commands, proposals, results, the pending-proposal limit, timeouts and the audit log are all per session and per user.
- **Session lifetime is separate from conversation lifetime.** A user may keep one browser session across several chats; a session ends on explicit close, idle timeout, or disconnect. This removes the per-conversation code churn.
- **The pairing code reaches the user through the app, not through the model.** If the agent simply replied with the code, a page the agent reads could cause it to be relayed to someone else. Anyone who pairs their own extension to a session sees the agent's proposals and can feed it false page content, so the code is shown by the user's own web app (or handed to the extension by it, D7); the agent only learns whether the session is pending or paired.
- **Trust boundary unchanged.** The server never approves anything; approval stays in the extension. The code proves possession only, so the session's user identity (D5) is what ties an extension to a person.
- **Exposure.** Because it listens beyond loopback, it needs TLS and identity from the first version (D1, D2).
- **Protocol impact.** The extension protocol (pair, command, propose, result) stays largely as it is with a session scope added; the MCP tools stay, moving transport from stdio to HTTP. This is the HTTP transport previously deferred in the browser-control and agent-session work.
- **Language.** The build change for this redesign also migrates the connection manager (`services/connection-manager`) from JavaScript to TypeScript, per [ADR 004](/decisions/004-typescript-as-project-language.md) (migration order, step 2). The redesign rewrites most of the service anyway (HTTP transport, session registry, per-session routing), so migrating in the same change avoids writing the new code in JavaScript and converting it afterwards. ADR 004 puts the shared wire types (`packages/types`, step 1) first, because the connection manager imports them; that change decides whether it migrates them first as a separate step or as part of its own work. The existing connection-manager tests move to TypeScript with it, and the extension (step 3) is not part of this.

*ADR 003:* this is the situation its reopen triggers describe (concurrent clients, per-agent isolation). The "convert the connection manager into the MCP service rather than wrapping it" decision still holds — the MCP surface stays inside the connection manager, now over HTTP — and the reconsideration is recorded in the ADR 003 addendum (task 2.2).

*Alternatives considered:* one shared pairing code for all users (rejected: no isolation); keeping a stdio child per conversation (rejected for multi-user: no sharing, churn, one fixed extension port); a separate proxy service in front (rejected, as in ADR 003: an extra hop and duplicated semantics with no benefit here).

### D10: Order of work — Proposed

Decisions and spikes first, then a thin walking skeleton: a Pi-SDK session service for one user (**built** as `add-agent-session-service`, using a per-conversation stdio child; its long-lived HTTP MCP counterpart is the D11 redesign); then a minimal web chat with login and "connect my browser"; the connection-manager redesign of D11 (its own change, after the session service has settled the client side; it includes the connection manager's TypeScript migration); then a per-user knowledge service when a concrete flow needs it. Small browser-control improvements continue in parallel. The parked popup change waits for the decision on where approvals are shown (popup, chat, or both).

## Spikes

| Id | Question | Settles |
|---|---|---|
| S1 | Does the home router return a private address for a public DNS record, and does DNS-challenge issuance with a zone-scoped token work end to end? | D2 |
| S2 | Does the extension accept web-page messaging from an HTTPS hostname on the LAN, and does a passkey registration work on that origin? | D5, D7 |
| S3 | Does the Pi SDK scope credentials per session, and can a session use a streamable-HTTP MCP server owned by another process? | D8, D9, D10 |
| S4 | For one realistic browser-control task on the local model: prompt tokens, wall time, GPU and RAM use; what happens to latency when a second user's request interleaves? | D4, D8 |

### Spike outcomes (recorded 2026-12-19)

- **S1 — deferred (needs owner action).** Requires router admin access and a Cloudflare
  zone-scoped token; cannot be run from this environment. Checklist recorded in ADR 005;
  D2 mechanics stay Proposed until it runs.
- **S2 — deferred (needs owner action).** Requires a LAN device with the extension loaded
  and an HTTPS origin serving the app; cannot be run from this environment. Checklist
  recorded in ADR 006; D5/D7 stay Proposed until it runs.
- **S3 — deferred (needs a running multi-process setup).** The client side of D11 (per-session
  credentials, externally owned streamable-HTTP MCP) is only meaningful once the always-on
  connection manager exists; deferring until that change is scoped. Known already: tool
  allowlists, isolation flags and inline MCP configuration work per session (from
  `add-agent-session-service`).
- **S4 — deferred (needs the inference hardware under load).** Measurement requires the GPU
  box and a realistic task run; D4 and the D8 scheduling proposal stay open until it runs.

## Risks / Trade-offs

- **[Provisional decisions read as settled]** → every decision carries a status; ADRs repeat it; spikes are named.
- **[Router blocks private addresses in public DNS]** → S1 tests it; fallbacks are a small local resolver or per-device hosts entries.
- **[Extension store review for broad permissions]** → treated as an open item with its own decision, not assumed.
- **[Holding user API keys is a liability]** → minimise storage, evaluate browser-held keys, never log, never in context.
- **[Local model too slow for several users]** → queueing, a smaller or mixture-of-experts model for agent loops, or routing heavier users to the Anthropic path.
- **[Remote phase weakens the local-privacy story]** → recorded in D3 and surfaced to users per conversation (D9).
- **[Redesigning the connection manager too early]** → D11 is recorded as a decision and a direction only; the current single-session service is kept until the session service and web chat show what the client side needs.
- **[Scope creep into building the services]** → non-goal; this change only records decisions and spikes.

## Open Questions

- Co-host or split (D4) — after S4.
- Whether the graph database separates users by database or partition — knowledge-service design.
- Extension distribution route — before any family member is onboarded.
- Connection-manager migration (D11): whether `packages/types` is migrated first as its own change or inside the redesign change; decided in that change.
- Browser-control sessions (D11): whether a session is strictly one extension to one conversation (proposed: yes, since one tab cannot take parallel commands) or can be shared; session idle timeout and pairing-code lifetime; whether the code is typed, scanned, or handed over by the app; how the session token reaches the agent's MCP client. All can be settled in the connection-manager redesign change.
