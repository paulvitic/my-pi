---
type: Reference
title: "ADR 007: Inference Routing, Provider Keys and Privacy Tiers"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T18:48:12Z }
sources:
  - id: change-design
    resource: ../../openspec/changes/platform-foundations-decisions/design.md
    title: platform-foundations-decisions design (D8-D9)
    author: human:paul
    last_modified: 2026-12-19T00:00:00Z
  - id: proposal
    resource: ../../openspec/changes/platform-foundations-decisions/proposal.md
    title: platform-foundations-decisions proposal (Why These Decisions)
    author: human:paul
    last_modified: 2026-12-19T00:00:00Z
---

# ADR 007: Inference Routing, Provider Keys and Privacy Tiers

## Status

- **D8 — Inference routing:** ✅ Accepted for the shape (per-user provider setting, shared
  queue for local model); ⚠️ Proposed for scheduling details, pending spike S4.
- **D9 — Provider keys and privacy tiers:** ⚠️ Proposed. The key-handling rules are stated as
  requirements; the "browser-held keys" alternative is to be evaluated before any key is
  stored.

## Context

The inference server has a single GPU. Page reads are large — up to ~20k characters per
`read-page` result — so prompt processing of a fresh page is slow relative to generation,
and a second user's request can evict the first user's cached context. The platform's
differentiator is privacy: with the local model, page content and chat never leave the house.
That story only holds as long as routing respects it.

Multi-user introduces two new pressures: several people want the model at once, and some may
want a stronger cloud model for hard tasks. Both must be accommodated without silently
breaking the privacy promise or letting one user's spend become another's problem.

## Decisions

### D8: Inference routing — Accepted (shape); Proposed (scheduling)

Each user has a **provider setting**: the local model, or Anthropic with **the user's own
API key**. Local-model users share **one queue** and wait their turn; Anthropic users bypass
it entirely.

Proposed scheduling (**pending spike S4**): hold the model **per user turn**, releasing it if
the user takes longer than a timeout to answer an approval. Per-call leasing would evict the
cached context on every tool call; holding through long approvals would leave the GPU idle
while one user thinks. The turn-hold is the compromise between the two failure modes.

*Why per-user keys, not a household pool:* a shared pool makes spend attribution impossible
and turns one user's runaway agent loop into everyone's outage. API keys (not consumer
subscription logins) are the supported path because they are programmatically scoped and
capped.

### D9: Provider keys and privacy tiers — Proposed

User-supplied API keys are the most sensitive secret the platform would hold. Requirements:

- **Encrypted at rest.**
- **Never returned to the browser after entry** (write-only from the client's perspective).
- **Never logged** — not in server logs, not in the audit log.
- **Never placed in model context.**
- Entered only over HTTPS (see [ADR 005](/decisions/005-deployment-domain-and-network.md)).

An alternative to evaluate before committing to storage: **keep the key in the user's browser
and send it per request**, so the server holds it only in memory for the duration of one
call. This trades server-side convenience for a smaller liability surface.

Privacy-tier rules:

- **Every conversation states which provider it uses**, because page content leaves the house
  on the Anthropic path. The disclosure is not a settings detail; it is the user-facing
  privacy contract.
- An **optional policy can restrict banking and tax sites to the local model** — a
  user-level rule that overrides the provider setting for sensitive origins.
- A **per-user spend cap and visible cost counter** are required, because read-page output is
  large and agent loops repeat it. The cap is enforced server-side before a cloud request is
  issued.

### Implementation note: local model use today (add-per-user-agent-sessions)

The service as built differs from D8's shared queue for now, by decision: only one run at a time may use the local
model, first come first served, and a second user is **refused** ("busy, try later", naming who is using it) instead of
being queued. The hold lasts for a whole run, approval waits included, and a run is stopped after a maximum run time
(default 20 minutes). Rationale: one GPU cannot serve sessions in parallel and this is internal family use. A queue, the
per-turn release (spike S4) and the cloud path that bypasses the gate remain as described above.

## Consequences

### Positive

- The privacy story stays honest: users always know whether their page content left the house.
- One GPU serves multiple local users predictably (queue) instead of thrashing (unbounded concurrency).
- Spend is attributed and bounded per user; no shared-billing surprises.

### Negative / Costs

- Queueing means local-model users wait during contention; the turn-hold scheduling is unproven until S4.
- Holding user API keys (if the stored-key option wins) is a real liability: encryption at rest, rotation, breach response all become this platform's problem.
- The site-restriction policy adds configuration surface and a failure mode (a restricted site becomes unusable for cloud-model users).

## Alternatives Considered

- **One shared household API key** — rejected in D8: no spend attribution, one user's loop starves everyone.
- **Unlimited concurrent local requests** — rejected: single GPU, context eviction makes interleaving slow for everyone.
- **Per-call model leasing** — rejected in D8 scheduling: evicts cached context on every tool call.
- **Hold model through approvals** — rejected in D8 scheduling: idles the GPU while the user thinks.
- **Server never sees keys (browser-held)** — *kept as an alternative to evaluate*, not rejected; it is the leading candidate for minimizing liability if the per-request overhead proves acceptable.
- **Consumer subscription logins (e.g. claude.ai plan sharing)** — rejected in D9: not programmatically scoped or capped; API keys are the supported path.

## Related

- [ADR 005: Deployment, Domain and Network](/decisions/005-deployment-domain-and-network.md) — HTTPS requirement for key entry; hosting topology affects inference capacity
- [ADR 006: Identity, Tenancy, Sessions and Extension Pairing](/decisions/006-identity-tenancy-and-browser-control-sessions.md) — per-user provider settings ride on the user record
- Design record: `openspec/changes/platform-foundations-decisions/design.md` (D8–D9, spikes S3, S4)

## Review History

- **2026-12-20:** Added the implementation note (refuse instead of queue; hold per run). The earlier human verification covered the text before this note and needs re-confirming.
- **2026-12-19:** Created from the `platform-foundations-decisions` change design (D8–D9).
  D8 shape Accepted, scheduling Proposed pending S4; D9 Proposed, browser-held-key
  alternative to be evaluated before any storage commitment.