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
- [Auth Model](/auth-model.md) — what pairing actually does today, and what remains undecided

## Implementation

- [Browser Control](/browser-control.md) — the WebSocket server, Chrome MV3 extension and MCP surface that work today, and how to run them
- [Agent Session Service](/agent-session-service.md) — the local chat service on the Pi SDK, with the browser tools, and how to run it
- [Troubleshooting](/troubleshooting.md) — connection issues and development fixes

## Decisions

- [ADR 001: Monorepo Structure](/decisions/001-monorepo-structure.md) — pnpm workspaces with services/packages/apps
- [ADR 002: Database Choice](/decisions/002-database-choice.md) — Neo4j for knowledge, PostgreSQL for operational data
- [ADR 003: Browser Control Evolution](/decisions/003-browser-control-evolution.md) — convert the service to MCP rather than wrapping it
- [ADR 004: TypeScript as the Project Language](/decisions/004-typescript-as-project-language.md) — all code eventually TypeScript; native type stripping, separate type check

## Vault conventions

Managed by the `okf-knowledge` skill (`.pi/skills/okf-knowledge/SKILL.md`), strict OKF v0.2.

- Links are bundle-relative absolute paths starting with `/`, rooted at this vault (`docs/`).
- Every concept page carries frontmatter; `type` is required.
- Provenance matters: claims trace to OpenSpec artifacts, capability specs, or shipped code.
  Sections marked *supplementary* are agent-added analysis, not recorded decisions.
- The pi llm-wiki extension does **not** manage this vault. See `openspec/config.yaml`
  (`documentation.boundary`) for the ownership split.