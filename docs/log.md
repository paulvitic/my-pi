# Vault Update Log

## 2026-12-23

* **Update**: For `connect-knowledge-to-sessions`. [Agent Session Service](/agent-session-service.md) documents `KNOWLEDGE_URL`,
  `KNOWLEDGE_TOKEN_SECRET`, the `identityToken`, `urlEnv` and `details` options and a memory runbook; [ADR 010](/decisions/010-knowledge-store-and-memory.md)
  records the wiring and the approval-card rule as built; [Architecture](/architecture.md) section 4 updated.

## 2026-12-22

* **Update**: For `add-knowledge-mcp-endpoint`. [ADR 010](/decisions/010-knowledge-store-and-memory.md) now records the standalone Knowledge MCP
  service, the signed identity token and the provenance rule as built; [Architecture](/architecture.md) section 4 has the run instructions.

## 2026-12-21

* **Creation**: Added [ADR 010: Knowledge Store and User Memory](/decisions/010-knowledge-store-and-memory.md) for `add-knowledge-store`.
  It resolves the "database or partition" question left open in [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) D6
  (partition by `userId`), with a note in [ADR 002](/decisions/002-database-choice.md). [Architecture](/architecture.md) section 4 status updated.

## 2026-12-21

* **Creation**: Added [ADR 009: Session Extras](/decisions/009-session-extras.md), which renames the "tools gateway" of
  [ADR 008](/decisions/008-agent-tools-gateway.md) (now superseded; decision unchanged). [Architecture](/architecture.md) 2c and
  [Agent Session Service](/agent-session-service.md) use the new names (`ENABLE_SESSION_EXTRAS`, `session-extras.config.yaml`, `local__<tool>`).

## 2026-12-20

* **Update**: For `add-per-user-agent-sessions`. [Agent Session Service](/agent-session-service.md),
  [Architecture](/architecture.md) 2b and [Quick Start](/quick-start.md) now describe one conversation per signed-in user,
  sessions (and the pairing code) starting at the first message, one conversation at a time with the browser tools, and the
  local model serving one person at a time (refused with the holder's name, whole-run hold, `MAX_RUN_MS`).
  [ADR 007](/decisions/007-inference-routing-provider-keys-and-privacy.md) records that this refuses instead of queueing;
  its earlier human verification no longer covers the edited text. [ADR 008](/decisions/008-agent-tools-gateway.md)
  consequences updated (credentialed services are built for the right user from the first message).

## 2026-12-20

* **Update**: [Troubleshooting](/troubleshooting.md) gained "The assistant says it cannot use my browser" (a second
  browser-control process holds port 8765, so the agent session service's own server cannot start) and the port-in-use
  message is now one plain line. [Quick Start](/quick-start.md) warns not to run a standalone connection manager next to the
  agent session service. From `surface-browser-tools-availability`.
* **Update**: Simplified [Quick Start](/quick-start.md): a "Which process do I need?" table up front (the chat service starts
  its own browser-control server, so `pnpm dev:server` is only for testing the extension alone), three short cases, trimmed
  reference tables. Removed `#` comments from all shell code blocks across the vault (they break copy-and-paste) and moved
  the explanations into the text; added that rule to the [index](/index.md) conventions.
* **Update**: Archive-time sync for `define-agent-tools-gateway` (vault_sync gate). [ADR 008](/decisions/008-agent-tools-gateway.md)
  moved from draft to stable (built, archived; not yet human-verified; real-model run still pending). Its other pages were
  already updated with the change. Also checked `define-default-agent-foundations`: no vault update needed.

* **Creation**: Added [ADR 008: Agent Tools Gateway](/decisions/008-agent-tools-gateway.md) (draft until the
  `define-agent-tools-gateway` change is archived).
* **Update**: [Architecture](/architecture.md) gained "2c. Tools Gateway" with the routing flow and a pointer from the
  approval flow. [Agent Session Service](/agent-session-service.md) gained a "Tools gateway" runbook (register a tool,
  service URLs, approvals, credentials, key rotation, troubleshooting) and three environment variables.
  [Index](/index.md) lists the ADR.
* **Update**: Reworked the same pages after the design was simplified: there is no separate gateway layer. The agent's own MCP
  client reaches remote services, one `tool_call` hook handles approval for every tool, and only in-process tools and
  credential resolution remain ours. [ADR 008](/decisions/008-agent-tools-gateway.md), [Architecture](/architecture.md) and
  the [runbook](/agent-session-service.md#tools-gateway) now describe `services:` config, fail-closed approval for remote
  tools, and the owner-known-at-conversation-start limit for credentialed services.

## 2026-12-19

* **Update**: Archive-time sync for `wire-identity-startup-in-agent-session` (vault_sync gate).
  Identity authentication is now wired into the Agent Session Service startup path
  (`IDENTITY_ENABLED=true`, off by default). Updated [architecture](/architecture.md) —
  "None of it is built" → identity partially built; Session Management section status corrected.
  [auth-model](/auth-model.md) — top status note, tenancy line and env-var pointer updated.
  [Agent Session Service](/agent-session-service.md) — "no login" claim replaced with the
  optional passkey login. [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md)
  D5 status moved to "partially built".

## 2026-12-20

* **Creation**: Added [Quick Start](/quick-start.md) runbook covering how to start all my-pi services and database containers
  for local development. Covers three scenarios: agent-only (no identity), full stack with identity enabled, and connection
  manager + extension testing. Includes commands reference, environment variables table, and troubleshooting section.
  Updated root README to link to this guide instead of duplicating setup instructions.

* **Update**: `add-user-identity-and-beta-access` change implementation in progress. Identity core package complete:
  domain types, DatabaseAdapter contract (in-memory + PostgreSQL), WebAuthn verification via @simplewebauthn/server,
  opaque session tokens, invite mint/consume with audit logging, sliding-window rate limiter, migration runner.
  38 tests passing across identity package. HTTP integration (task group 4) and session scoping (group 5) deferred
  to next focused effort. ADR 006 status updated to "partially-built". Auth model doc reflects built vs. deferred items.

## 2026-12-19

* **Update**: Archive-time sync for `platform-foundations-decisions` (vault_sync gate). The
  "Future (Undecided)" section of [architecture](/architecture.md) still claimed deployment and
  identity were undecided; rewritten as "Future (Partly Decided)" pointing at ADR 005 and ADR 006,
  keeping containerization/messaging and the unbuilt status honest. No other page described these
  topics in a way the change made untrue.
* **Update**: Archive-time sync for `add-navigation-origin-policy`. The Site Access Policy section of
  [browser-control](/browser-control.md) and the service runbook were written with the change; added
  its archived change as a source, and noted the policy in the extension's responsibilities in
  [architecture](/architecture.md). No other page described behaviour the change made untrue.
* **Creation**: Added [ADR 005](/decisions/005-deployment-domain-and-network.md) (LAN first but designed for remote;
  `myhelpers.app` DNS-only + DNS-challenge wildcard cert pending spike S1; remote-access path deferred with trade-offs
  recorded; hosting topology open pending measurement S4) and [ADR 007](/decisions/007-inference-routing-provider-keys-and-privacy.md)
  (per-user provider setting, shared local-model queue with proposed turn-hold scheduling, provider-key handling rules,
  per-conversation provider disclosure, optional site restrictions and spend caps). Both from the
  `platform-foundations-decisions` change design (D1–D4, D8–D9).
* **Creation**: Added [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) (passkeys with one-time invites — Proposed
  pending S2; per-user tenancy rule — Accepted as a principle; web-app-driven extension pairing — Proposed pending S2;
  always-on connection manager with browser-control sessions — Proposed). Recorded the ADR 003 re-examination: it stands.
* **Update**: [ADR 003](/decisions/003-browser-control-evolution.md) addendum recording the multi-user re-examination
  (D6/D11): stands, MCP surface stays inside the connection manager. [ADR 004](/decisions/004-typescript-as-project-language.md)
  note: the connection-manager TypeScript migration rides with the D11 redesign change.
* **Update**: [Auth Model](/auth-model.md) rewritten around the decision: pairing code properties unchanged, but the
  "Not Yet Decided" table now splits into "Decided, Not Yet Built (ADR 006)" and genuinely open items (agent credentials,
  RBAC scopes, IdP, compliance, extension distribution).
* **Update**: [Architecture Overview](/architecture.md) status block and Future sections now reference ADRs 005–007;
  Session Management and Knowledge MCP sections state what is decided (identity shape, D6 tenancy constraint) vs still open.
* **Decision**: Spikes S1–S4 explicitly deferred with reasons and run-checklists recorded (S1, S2 in
  [ADR 005](/decisions/005-deployment-domain-and-network.md) and [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md);
  S3, S4 in the change design). All four need owner actions or hardware not available to the agent;
  no decision status was advanced on their account.

## 2026-12-14

* **Update**: Documented the navigation site access policy in [browser-control](/browser-control.md)
  (exact-origin rule, session-only allowed sites, decisions in the extension, limits) and noted it
  in the [agent session service](/agent-session-service.md) runbook; replaced the "navigation without
  approval" known gap. A navigation to a new site now waits up to a minute for the user's decision, and the request
  notification carries the same two buttons as the popup.
* **Update**: Archive-time sync for `add-agent-session-service`. Added the Agent Session Service to
  [architecture](/architecture.md) (implemented, single user; Session Management stays future) and
  updated its technology stack for TypeScript; added two known gaps to
  [browser-control](/browser-control.md) (navigation without approval, one server at a time on port
  8765) and a pointer to the service; marked [ADR 004](/decisions/004-typescript-as-project-language.md)
  implemented and repointed its source to the archived change.

## 2026-12-13

* **Creation**: Added [Agent Session Service](/agent-session-service.md), a runbook for the local
  chat service built on the Pi SDK (how to run it, configuration, safety properties, known
  pairing-code limitation).
* **Creation**: Added [ADR 004](/decisions/004-typescript-as-project-language.md), recording
  TypeScript as the project language (native type stripping, separate type check, incremental
  migration of existing JavaScript).
* **Update**: Archive-time sync for `add-browser-control-mcp-surface`. Rewrote
  [browser-control](/browser-control.md) (approval-first model, read-page, MCP surface, known
  gaps; dropped the stale 87-test and "connects automatically" claims). Updated
  [architecture](/architecture.md) (MCP surface now built, approval flow, dual-layer safety),
  [auth-model](/auth-model.md) (pairing code file, mutation approval) and added an
  implementation note to [ADR 003](/decisions/003-browser-control-evolution.md). Also repointed
  source links that still targeted the pre-archive path of `project-restructure-and-documentation`.

* **Update**: Added a "Running as an MCP Server" runbook section to
  [browser-control](/browser-control.md) (Pi wiring, stderr pairing code, tool overview).
  Other statements on that page still describe the POC (direct `write-field`, "no
  auto-submit") and are left for the archive-time vault sync of
  `add-browser-control-mcp-surface`.

## 2025-12-13

* **Update**: [ADR 003](/decisions/003-browser-control-evolution.md) changed from "separate
  MCP proxy service" to **convert the connection manager into an MCP service**. This
  supersedes `design.md:62`; the earlier wording was a direction that was never weighed
  against the convert option. The audit finding that its rationale was agent-added analysis
  prompted the review.
* **Update**: Removed the phantom fifth service from [architecture](/architecture.md) —
  diagram, core-services section, and both data flows no longer show a separate
  browser-control service or an extra hop.

* **Curation**: Removed invented claims from [architecture](/architecture.md),
  [auth-model](/auth-model.md), [database-strategy](/database-strategy.md), and
  ADR 001/003 after a provenance audit against OpenSpec artifacts and shipped code.
  The auth page described token lifetimes, an IdP vendor shortlist, and pairing-code
  expiry that do not exist in code. Analysis added by an agent rather than recorded as
  a decision is now labelled *supplementary*.
* **Creation**: Converted this directory to an OKF v0.2 vault. Renamed `README.md` to
  `index.md`; added required `type` frontmatter to every concept page; converted
  internal links to bundle-relative absolute paths.
* **Creation**: Added [troubleshooting](/troubleshooting.md) as a Playbook and
  [browser-control](/browser-control.md) as a Runbook.