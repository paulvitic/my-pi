# Vault Update Log

## 2026-12-19

* **Update**: Archive-time sync for `add-navigation-origin-policy`. The Site Access Policy section of
  [browser-control](/browser-control.md) and the service runbook were written with the change; added
  its archived change as a source, and noted the policy in the extension's responsibilities in
  [architecture](/architecture.md). No other page described behaviour the change made untrue.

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