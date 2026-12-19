---
type: Reference
title: "ADR 005: Deployment, Domain and Network"
tags: [my-pi]
status: stable
generated: { by: pi/claude-opus-4-6, at: 2026-12-19T12:03:59Z }
verified: { by: human:paul, at: 2026-12-19T12:03:59Z }
sources:
  - id: change-design
    resource: ../../openspec/changes/platform-foundations-decisions/design.md
    title: platform-foundations-decisions design (D1-D4)
    author: human:paul
    last_modified: 2026-12-19T00:00:00Z
  - id: proposal
    resource: ../../openspec/changes/platform-foundations-decisions/proposal.md
    title: platform-foundations-decisions proposal (Why These Decisions)
    author: human:paul
    last_modified: 2026-12-19T00:00:00Z
---

# ADR 005: Deployment, Domain and Network

## Status

- **D1 — LAN first, remote later:** ✅ Accepted (2026-12-19), confirmed by the project owner.
- **D2 — One real domain with valid TLS:** ✅ Accepted for the domain (`myhelpers.app`);
  the certificate mechanics are **Proposed, pending spike S1**.
- **D3 — Remote access path:** ⏸️ Deferred; trade-offs recorded below so the LAN phase does not preclude any option.
- **D4 — Hosting topology:** ❓ Open; to be decided after measurement (spike S4).

## Context

The platform today runs entirely on loopback: the connection manager binds `127.0.0.1`, the
chat page is served locally, and the extension hard-codes `ws://127.0.0.1:8765`. The product
is headed toward family members using it from their own devices on the home network, and
eventually from outside the house. Two forces shape every deployment decision:

- **Remote access is wanted later**, so choices made now must not assume loopback or a fixed
  address, or remote access becomes a rework instead of an addition.
- **Browsers treat plain-HTTP LAN IPs as insecure contexts**, which blocks passkeys and
  complicates third-party sign-in — so "just use an IP for now" quietly breaks the identity
  plan ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md)).

The inference server has a single GPU and may also host the app, but that coupling has never
been measured.

## Decisions

### D1: LAN first, remote later; design as if remote from day one — Accepted

Initial deployment is the home network. Access from outside the house is wanted later.
Authentication is required from the first version — there is no "trusted because you are on
the LAN" mode. No component may assume loopback or a fixed address.

*Alternative rejected:* LAN-only with trust-by-network. It bakes in an assumption that fails
the moment remote access is added, and it is weak for a household with guests' devices.

### D2: One real domain with valid TLS — Accepted (domain); Proposed (mechanics)

The app lives under `myhelpers.app`, with DNS on Cloudflare. The `.app` TLD is
HSTS-preloaded, so HTTPS is mandatory, which matches the intent.

Proposed mechanics (**pending spike S1**):

- A DNS-only record resolving to the private LAN address.
- A wildcard certificate issued by DNS challenge, using a Cloudflare API token limited to
  this zone (DNS edit only), so no inbound port needs to be opened.
- A stable LAN hostname for family devices.
- Two names — a LAN name now, a tunnel-fronted name later — avoid needing split DNS, which
  the home router probably cannot provide.

*Alternatives rejected:* bare IP with HTTP (insecure context, breaks passkeys); an internal CA
(every family device would have to trust it); `vitic.net` / `vitic.org` (kept for
family-internal uses, not the product).

### D3: Remote access path — deferred, trade-off recorded

The remote-access mechanism is deliberately **not chosen now**. When the remote phase starts,
three options will be weighed:

| Option | Pros | Cons |
|---|---|---|
| Cloudflare Tunnel | Outbound only; works without port forwarding | Cloudflare terminates TLS and can see page content and chat |
| End-to-end encrypted mesh VPN | Private | Needs a client on every device — hard for non-technical users |
| Port forwarding with own TLS | Private | Unavailable on some ISP line types |

The privacy cost matters because the local model's selling point is that data stays in the
house. The only decision recorded now is that **the LAN phase must not preclude any of the
three** — no component may assume loopback or a fixed address (that is D1).

### D4: Hosting topology — Open, decide after measurement

Two shapes are viable:

- **Co-hosted:** app services run on the inference machine, resource-capped, box not exposed
  to the internet.
- **Split host:** a separate small machine runs the app and graph database; the inference
  machine serves as a LAN backend. Gives separate failure domains and decouples OS upgrades.

The deciding data is a measurement, not an opinion: run one realistic browser-control task
against the local model and record prompt tokens, wall time, GPU and RAM use (spike S4).

## Consequences

### Positive

- Remote access is an addition, not a rework; no loopback assumptions anywhere.
- A real hostname keeps passkeys and extension-to-page messaging working from day one.
- The privacy trade-off of each remote option is visible before it is chosen.

### Negative / Costs

- TLS setup (DNS challenge, certificate renewal) is more work than "run on localhost".
- Two hostnames (LAN now, remote later) means DNS and certificate management from the start.
- D4 stays open until measured; services may need container/resource caps if co-hosted.

## Alternatives Considered

See the per-decision alternative lists above. The cross-cutting rejected alternative is
**"start simple on loopback and fix networking later"**: it was rejected because the identity
plan (passkeys), the extension pairing plan, and browser security all require a real HTTPS
origin from the first multi-user version.

## Spike S1 — deferred (2026-12-19)

Not run: requires router admin access and a Cloudflare zone-scoped token, which are owner
actions outside this environment. When run, record the outcome here and move D2 mechanics to
Accepted or revise. Checklist:

1. Create a DNS-only record for the LAN hostname pointing at the private LAN address; check
   the router/ISP does not strip or override it (some routers refuse private addresses in
   public zones, or resolve them inconsistently from inside the LAN).
2. Issue a wildcard certificate via DNS challenge using a Cloudflare API token scoped to the
   zone with DNS-edit only; verify renewal works headlessly.
3. Confirm family devices reach the app by the stable LAN hostname over HTTPS with a valid
   certificate (no browser warnings).

Fallbacks if S1 fails: a small local resolver (e.g. dnsmasq/CoreDNS on the LAN), or per-device
hosts entries — both recorded as acceptable degradation, neither preferred.

## Related

- [ADR 002: Database Choice](/decisions/002-database-choice.md) — where data lives once services are provisioned
- [ADR 006: Identity, Tenancy, Sessions and Extension Pairing](/decisions/006-identity-tenancy-and-browser-control-sessions.md) — why a real origin matters for passkeys
- [ADR 007: Inference Routing, Provider Keys and Privacy Tiers](/decisions/007-inference-routing-provider-keys-and-privacy.md) — the privacy story this ADR's network choices feed into
- Design record: `openspec/changes/platform-foundations-decisions/design.md` (D1–D4, spike S1)

## Review History

- **2026-12-19:** Created from the `platform-foundations-decisions` change design (D1–D4).
  D1 Accepted; D2 domain Accepted / mechanics pending S1; D3 deferred with trade-offs
  recorded; D4 open pending S4.