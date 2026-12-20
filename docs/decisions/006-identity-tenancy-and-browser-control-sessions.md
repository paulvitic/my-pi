---
type: Reference
title: "ADR 006: Identity, Tenancy, Browser-Control Sessions and Extension Pairing"
tags: [my-pi]
status: partially-built
generated: { by: pi/claude-opus-4-6, at: 2026-12-19T12:03:59Z }
sources:
  - id: identity-wiring-change
    resource: ../../openspec/changes/wire-identity-startup-in-agent-session/proposal.md
    title: wire-identity-startup-in-agent-session change (identity startup wiring)
verified: { by: human:paul, at: 2026-12-19T12:03:59Z }
sources:
  - id: change-design
    resource: ../../openspec/changes/platform-foundations-decisions/design.md
    title: platform-foundations-decisions design (D5-D7, D11)
    author: human:paul
    last_modified: 2026-12-19T00:00:00Z
  - id: proposal
    resource: ../../openspec/changes/platform-foundations-decisions/proposal.md
    title: platform-foundations-decisions proposal (Why These Decisions)
    author: human:paul
    last_modified: 2026-12-19T00:00:00Z
---

# ADR 006: Identity, Tenancy, Browser-Control Sessions and Extension Pairing

## Status

- **D5 — Identity (passkeys with one-time invites):** ⚠️ Partially built — the identity package and
  its agent-session startup wiring are implemented (`IDENTITY_ENABLED=true`, off by default); the
  extension pairing surface for passkey login is still pending spike S2.
- **D6 — Tenancy rule:** ✅ Accepted as a principle; mechanics Proposed. The per-user
  knowledge scope is **Accepted as a principle**; the database separation mechanics are left
  to the knowledge-service design.
- **D7 — Extension pairing via the web app:** ⚠️ Proposed, pending spike S2.
- **D11 — Always-on connection manager with browser-control sessions:** ⚠️ Proposed. Recorded
  as a decision and a direction only; the current single-session service is kept until the
  session service and web chat show what the client side needs.

## Context

The platform has exactly one user today: the owner, hard-coded into the agent session
service, with no login at all. The connection manager pairs extensions with a hand-copied
hex code that changes on every server start — and under Pi, the MCP server dies with the Pi
session, so every conversation means a new code. The audit log is one global list. Nothing
in any component knows what a "user" is.

The product direction is a household application: about six family members, non-technical,
on desktop browsers, each driving their own browser through their own agent conversations.
That direction forces three decisions at once — who a user *is* (identity), how the system
*isolates* users from each other (tenancy), and how a user's browser *connects* to the
platform (pairing and sessions).

Two constraints shaped the options:

- The identity mechanism must work on a LAN HTTPS origin without an email service, because
  the users are family, not sign-up volunteers.
- Browser-control pairing today proves nothing about *who* is pairing; it proves only that
  someone typed the code. Multi-user requires the code to bind an extension to a person.

## Decisions

### D5: Identity — passkeys with one-time invite links (Proposed, pending S2)

For about six users: the owner mints a **one-time invite link**; the invitee registers a
**passkey**. There is no password and no email service to operate. A lost device means a
fresh invite. Passkeys are bound to the parent domain, so they work across the LAN and later
remote hostnames. Google sign-in can be added later without changing the model.

*Alternatives rejected:* passwords (weak, support burden); email magic links (needs
deliverability setup); a self-hosted identity provider (heavy for six users).

*Spike S2 settles:* whether passkey registration works on the LAN HTTPS hostname
([ADR 005](/decisions/005-deployment-domain-and-network.md)).

### D6: Tenancy rule — Accepted as a principle; mechanics Proposed

**Nothing in the platform may assume a single user.** Concretely:

- The connection manager routes commands **by user**, not "first paired socket wins".
- The audit log is **per user** and visible to that user.
- The knowledge store is **scoped per user**, with the scope enforced *inside the service* —
  never by trusting the agent or a query it composes. A raw query MCP is not exposed to
  family users; knowledge access is a narrow tool surface (search, ingest).

Whether the graph database separates users by database or by partition depends on the Neo4j
edition in use and is left to the knowledge-service design. *Resolved by [ADR 010](/decisions/010-knowledge-store-and-memory.md):
Neo4j Community has one database, so users are separated by a `userId` partition enforced in the store.*

*ADR 003 re-examination:* its reopen triggers include concurrent clients and per-agent
isolation. These are now arguably met in spirit, but each user has their own browser, not a
shared pool; per-user routing inside the one process is still simpler than a proxy. The
proposed outcome — recorded as an addendum to ADR 003 — is that **ADR 003 stands**: the MCP
surface stays inside the connection manager, now over HTTP with session scope.

### D7: Extension pairing via the web app (Proposed, pending S2)

After login, the web app hands the extension its token using the extension's
`externally_connectable` channel, restricted to the app's origin. This replaces the
hand-copied code and the previously deferred emailed-token idea. The token it hands over is
the **one-time pairing code of a browser-control session** (D11). The extension's server URL
becomes configurable.

Distribution to non-technical users (an unlisted Chrome Web Store listing, given the
extension's broad permissions and the review that implies) is an open item, to be decided
before any family member is onboarded.

### D11: Always-on connection manager with browser-control sessions (Proposed)

*Origin:* raised while using the first agent session service, where each conversation starts
its own connection-manager process (spawned over stdio by the agent's MCP client), so the
pairing code changes with every conversation and nothing can be shared between users. The
current setup is the single-session special case of this design.

The connection manager runs as **its own long-lived service**. A **browser-control session**
is an explicit object:

- It belongs to **one authenticated user**.
- It is requested when that user (and their agent conversation) needs browser control.
- It gets its own **one-time, short-lived pairing code**. Pairing an extension with the code
  binds that extension's connection to the session.

Key properties:

1. **Routing, not one shared socket.** Each extension keeps its own WebSocket; the server
   holds a registry mapping session to extension connection. The agent side reaches the same
   sessions over MCP on **streamable HTTP**, with a session-scoped bearer token, instead of a
   stdio child per conversation. Commands, proposals, results, the pending-proposal limit,
   timeouts and the audit log are all per session and per user.
2. **Session lifetime is separate from conversation lifetime.** A user may keep one browser
   session across several chats; a session ends on explicit close, idle timeout, or
   disconnect. This removes the per-conversation code churn.
3. **The pairing code reaches the user through the app, not through the model.** If the agent
   simply replied with the code, a page the agent reads could cause it to be relayed to
   someone else. Anyone who pairs their own extension to a session sees the agent's proposals
   and can feed it false page content, so the code is shown by the user's own web app (or
   handed to the extension by it, D7); the agent only learns whether the session is pending
   or paired.
4. **Trust boundary unchanged.** The server never approves anything; approval stays in the
   extension. The code proves possession only, so the session's user identity (D5) is what
   ties an extension to a person.
5. **Exposure.** Because it listens beyond loopback, it needs TLS and identity from the first
   version ([ADR 005](/decisions/005-deployment-domain-and-network.md), D5 above).
6. **Protocol impact.** The extension protocol (pair, command, propose, result) stays largely
   as it is with a session scope added; the MCP tools stay, moving transport from stdio to
   HTTP. This is the HTTP transport previously deferred in the browser-control and
   agent-session work.
7. **Language.** The build change for this redesign also migrates the connection manager from
   JavaScript to TypeScript, per [ADR 004](/decisions/004-typescript-as-project-language.md)
   (migration order, step 2). ADR 004 puts the shared wire types (`packages/types`, step 1)
   first; that change decides whether it migrates them first as a separate step or as part of
   its own work.

*Alternatives rejected:* one shared pairing code for all users (no isolation); keeping a
stdio child per conversation (for multi-user: no sharing, churn, one fixed extension port);
a separate proxy service in front (extra hop and duplicated semantics with no benefit here,
as in ADR 003).

## Consequences

### Positive

- Identity exists as a concept without passwords, an email service, or an IdP to operate.
- Tenancy is a rule, not a refactor: every future service builds on "per user" from day one.
- Browser-control sessions give a user one stable browser across conversations, ending the
  per-conversation pairing-code churn.
- The pairing-code leak path through the model is closed by design (code shown by the app,
  never returned to the agent).

### Negative / Costs

- Passkeys on a LAN origin are unproven until S2 runs; a failure forces a fallback decision.
- D11 is a substantial rewrite of the connection manager (HTTP transport, session registry,
  per-user routing, TypeScript migration) — deliberately deferred until the client side has
  settled.
- Extension distribution to non-technical users (store review for broad permissions) is an
  unresolved prerequisite for family onboarding.
- Until D11 lands, each conversation still owns its connection-manager child and pairing
  code — acceptable for the owner, not for family members.

## Alternatives Considered

- **Passwords or magic links for identity** — rejected in D5 (support burden, deliverability).
- **Trust-by-network for multi-user access** — rejected in [ADR 005](/decisions/005-deployment-domain-and-network.md) D1.
- **A raw Cypher MCP exposed to agents** — rejected in D6: unsafe for several users; the
  tool surface must be narrow and scope-enforced server-side.
- **Shared pairing code across users** — rejected in D11: no isolation.
- **Stdio child per conversation for multi-user** — rejected in D11: churn, no sharing.
- **Separate proxy service in front of the connection manager** — rejected in D11 and in
  ADR 003: extra hop, duplicated semantics.

## Spike S2 — deferred (2026-12-19)

Not run: requires a LAN device with the extension loaded and an HTTPS origin serving the app,
which are owner actions outside this environment. When run, record the outcome here and move
D5/D7 to Accepted or revise. Checklist:

1. Serve a minimal page over HTTPS on the LAN hostname (self-signed or DNS-challenge cert).
2. From that page, send an `externally_connectable` message to the installed extension;
   confirm Chrome accepts it from the HTTPS origin (not just from the store/extension pages).
3. Register a passkey on that origin from a family device's browser; confirm it persists and
   authenticates across a reload.

If passkey registration fails on the LAN origin, the fallback is to defer family onboarding
until the remote (tunnel-fronted) hostname exists — passkeys are bound to the parent domain,
so a real registered domain resolves it.

## Related

- [ADR 003: Browser Control Evolution](/decisions/003-browser-control-evolution.md) — reconsidered under D6/D11; stands with an addendum
- [ADR 004: TypeScript as the Project Language](/decisions/004-typescript-as-project-language.md) — the connection-manager migration rides with D11's build change
- [ADR 005: Deployment, Domain and Network](/decisions/005-deployment-domain-and-network.md) — the HTTPS origin passkeys and pairing need
- [Auth Model](/auth-model.md) — what exists today vs this decision
- Design record: `openspec/changes/platform-foundations-decisions/design.md` (D5–D7, D11, spikes S2)

## Review History

- **2026-12-19:** Created from the `platform-foundations-decisions` change design (D5–D7,
  D11). D6 accepted as a principle; D5, D7, D11 Proposed pending spike S2 and the client-side
  settling described in D10. ADR 003 reconsidered and stands (addendum recorded there).