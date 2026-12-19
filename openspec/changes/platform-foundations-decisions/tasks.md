# Tasks

All vault edits use the `okf-knowledge` skill with the repo's `docs/` as the vault root (OKF v0.2: frontmatter, markdown links, sources, `docs/log.md` entry). Do not use the llm-wiki tools on `docs/`. "Vault link check" means every markdown link and `resource:` path in `docs/` resolves to an existing file.

## 1. ADR 005: Deployment, domain and network

- [x] 1.1 Write `docs/decisions/005-deployment-domain-and-network.md` covering design D1-D4: LAN first with remote later, `myhelpers.app` on Cloudflare DNS with DNS-challenge TLS, the remote-access options and the privacy trade-off, and the co-host versus separate-host question left open. Each decision carries its Accepted or Proposed status. Verify the file has valid OKF frontmatter, links to ADR 003, and passes the vault link check.

## 2. ADR 006: Identity, tenancy, browser-control sessions and extension pairing

- [x] 2.1 Write `docs/decisions/006-identity-tenancy-and-browser-control-sessions.md` covering D5-D7 and D11: passkeys with one-time invites, the no-single-user-assumptions rule with per-user routing, audit and knowledge scope, web-app-driven extension pairing, and the always-on connection manager with session-scoped browser-control sessions (one-time pairing codes shown by the app and not through the model, routing by session, MCP over HTTP with a session token). Verify statuses are marked and the vault link check passes.
- [x] 2.2 Add an addendum to ADR 003 recording that its reopen triggers were reconsidered against the multi-user direction and the always-on connection manager (D11), with the proposed outcome that the decision stands (the MCP surface stays inside the connection manager, now over HTTP) and why. Verify the ADR 003 addendum links to ADR 006 and its existing sections are otherwise unchanged.
- [x] 2.3 Add a short note to ADR 004's migration order that the connection manager's migration (step 2) is planned together with the always-on redesign (D11), with `packages/types` (step 1) either migrated first or inside that change. Verify the note links to ADR 006 and the rest of ADR 004 is unchanged.

## 3. ADR 007: Inference routing, provider keys and privacy tiers

- [x] 3.1 Write `docs/decisions/007-inference-routing-provider-keys-and-privacy.md` covering D8-D9: one user at a time on the local model with the proposed per-turn lease, the optional per-user Anthropic provider with the user's own key, key-handling rules, per-conversation provider disclosure, optional site policy, and spend caps. Verify statuses are marked, no secret material or private hostnames and addresses appear, and the vault link check passes.

## 4. Vault integration

- [x] 4.1 Update `docs/auth-model.md` so the "Not Yet Decided" table points to ADR 006 and ADR 007 where those questions are now answered or proposed, without removing questions that remain open. Verify each changed row names the ADR and its status.
- [x] 4.2 Update `docs/architecture.md` so the future-services sections reference ADRs 005-007 and the single-tenant limits of the current connection manager are stated plainly. Verify no statement implies the future services are built.
- [x] 4.3 Update `docs/index.md` and `docs/log.md` for the three ADRs and the revisions. Verify the index lists all three ADRs with one-line descriptions and the log has a dated entry; the vault link check passes.

## 5. Spikes (run, or explicitly defer)

Each spike is time-boxed and records its outcome in the relevant ADR: the decision's status moves from Proposed to Accepted, is revised, or a deferral and reason are noted. No application code is merged as part of a spike.

- [x] 5.1 S1 (DNS and TLS): check the router's handling of a public record pointing to a private address, and a DNS-challenge certificate with a zone-scoped Cloudflare token. Verify the outcome is recorded in ADR 005, or the deferral is. — **Deferred** (needs owner action: router admin + Cloudflare token); checklist and fallbacks recorded in ADR 005.
- [x] 5.2 S2 (extension and passkeys): check whether the extension accepts web-page messaging from an HTTPS LAN hostname and whether passkey registration works on that origin. Verify the outcome is recorded in ADR 006, or the deferral is. — **Deferred** (needs owner action: LAN device + HTTPS origin); checklist recorded in ADR 006.
- [x] 5.3 S3 (Pi SDK): check per-session credential scoping and use of an externally owned streamable-HTTP MCP server, including whether a session-scoped bearer token can be supplied per session (the client side of D11). Already known from the single-user service: tool allowlists, isolation flags and an inline MCP configuration work per session; per-session credentials and HTTP MCP are not yet tried. Verify the outcome is recorded in ADR 007 and ADR 006 where relevant, or the deferral is. — **Deferred** (only meaningful once the always-on connection manager exists); reason recorded in the change design spike outcomes.
- [x] 5.4 S4 (inference measurement): run one realistic browser-control task against the local model and record prompt tokens, wall time, GPU and RAM use, plus the effect of an interleaved second request. Verify the figures are recorded in ADR 005 and ADR 007 without private identifiers, or the deferral is. — **Deferred** (needs the GPU box under load); reason recorded in the change design spike outcomes.

## Workflow follow-up

- Open a pull request for the branch and merge it before archiving; archive on a separate branch through a pull request, as for earlier changes.
- At archive time run the vault sync check; most of it is already done by tasks 4.1-4.3. No delta specs exist (`skip_specs: true`).
