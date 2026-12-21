---
okf_version: "0.2"
---

# my-pi Knowledge Vault

Project knowledge for the **my-pi** AI agent platform: browser automation via a
WebSocket connection manager, and a path toward session management and knowledge
retrieval services.

Only the Connection Manager and Browser Extension exist today. Concepts marked
`(future)` describe direction, not committed work.

## Project

- [Architecture Overview](/architecture.md) — current system design and the multi-service direction
- [Database Strategy](/database-strategy.md) — polyglot persistence decision; recorded, not implemented
- [Auth Model](/auth-model.md) — what pairing actually does today, what ADR 006 decides, and what remains open

## Implementation

- [Quick Start](/quick-start.md) — how to start all services and database containers for local development
- [Browser Control](/browser-control.md) — the WebSocket server, Chrome MV3 extension and MCP surface that work today, and how to run them
- [Agent Session Service](/agent-session-service.md) — the local chat service on the Pi SDK, with the browser tools, and how to run it
- [Identity Service](/identity-service.md) — package structure, adapter contract, deployment requirements, and rate-limit configuration
- [Troubleshooting](/troubleshooting.md) — connection issues and development fixes

## Decisions

- [ADR 001: Monorepo Structure](/decisions/001-monorepo-structure.md) — pnpm workspaces with services/packages/apps
- [ADR 002: Database Choice](/decisions/002-database-choice.md) — Neo4j for knowledge, PostgreSQL for operational data
- [ADR 003: Browser Control Evolution](/decisions/003-browser-control-evolution.md) — convert the service to MCP rather than wrapping it (re-examined 2026-12-19, stands)
- [ADR 004: TypeScript as the Project Language](/decisions/004-typescript-as-project-language.md) — all code eventually TypeScript; native type stripping, separate type check
- [ADR 005: Deployment, Domain and Network](/decisions/005-deployment-domain-and-network.md) — LAN first but designed for remote; `myhelpers.app` with DNS-challenge TLS; remote path deferred
- [ADR 006: Identity, Tenancy, Sessions and Extension Pairing](/decisions/006-identity-tenancy-and-browser-control-sessions.md) — passkeys + one-time invites; per-user tenancy rule; always-on connection manager with browser-control sessions
- [ADR 007: Inference Routing, Provider Keys and Privacy Tiers](/decisions/007-inference-routing-provider-keys-and-privacy.md) — per-user provider setting, shared local queue, key-handling rules and privacy disclosure
- [ADR 008: Agent Tools Gateway](/decisions/008-agent-tools-gateway.md) — superseded by ADR 009 (rename only)
- [ADR 010: Knowledge Store and User Memory](/decisions/010-knowledge-store-and-memory.md) — OKF pages as Neo4j nodes, per-user partition, read-only product scope, full-text search, MCP endpoint with signed identity token, session wiring with approval cards; seed, viewer and skills in drafts
- [ADR 009: Session Extras](/decisions/009-session-extras.md) — no separate gateway: in-process tools, Pi's own MCP client for remote services, one approval hook, encrypted per-user credentials

## Vault conventions

Managed by the `okf-knowledge` skill (`.pi/skills/okf-knowledge/SKILL.md`), strict OKF v0.2.

- Links are bundle-relative absolute paths starting with `/`, rooted at this vault (`docs/`).
- Every concept page carries frontmatter; `type` is required.
- Shell code blocks hold only commands, never `#` comments (they break copy-and-paste); explain in the text around them.
- Provenance matters: claims trace to OpenSpec artifacts, capability specs, or shipped code.
  Sections marked *supplementary* are agent-added analysis, not recorded decisions.
- The pi llm-wiki extension does **not** manage this vault. See `openspec/config.yaml`
  (`documentation.boundary`) for the ownership split.