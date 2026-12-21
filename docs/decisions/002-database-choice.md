---
type: Reference
title: "ADR 002: Database Strategy — Neo4j + PostgreSQL"
tags: [my-pi]
status: stable
---

# ADR 002: Database Strategy — Neo4j + PostgreSQL

## Status

✅ Accepted

## Date

2026-12-13

## Context

The platform will eventually need persistent storage for two distinct workloads that the browser control POC currently keeps in memory:

1. **Knowledge graph data** for the Knowledge MCP service — entities, concepts, and their relationships, accessed via graph traversal and semantic search. The existing OKF knowledge skill already uses Neo4j.
2. **Operational data** for the Session Management service — user sessions, authentication state, audit log retention, and configuration, accessed via transactions and relational queries.

We need to decide what to store where before building either service. This change only *documents* the decision; no databases are set up yet.

## Decision

Adopt a **polyglot persistence** strategy:

- **Neo4j** is the system of record for knowledge graph data (Knowledge MCP service).
- **PostgreSQL** is the system of record for operational data (Session Management service, audit log retention).

Neither database is provisioned by this change. See [Database Strategy](/database-strategy.md) for full detail.

## Rationale

### Why two databases instead of one?

The access patterns are fundamentally different:

| | Knowledge (Neo4j) | Operational (Postgres) |
|---|---|---|
| Primary ops | Multi-hop graph traversal, semantic search | ACID transactions, relational joins |
| Read/write ratio | Read-heavy | Write-heavy on session updates |
| Schema shape | Highly connected, evolving | Normalized, stable |
| Consistency needs | Eventual acceptable | Strong required |

Cramming both into one engine means either awkward graph emulation in SQL or weak transactional guarantees for sessions. Both are worse than accepting two engines with clear ownership.

### Why Neo4j for knowledge?

- Native graph storage; relationship traversal is O(neighborhood), not O(join explosion)
- Cypher expresses multi-hop patterns readably
- **Existing integration**: the OKF knowledge skill already targets Neo4j — choosing anything else forks the knowledge tooling
- Mature graph algorithms (path finding, centrality) available if needed later

### Why PostgreSQL for operational data?

- Proven ACID compliance where it matters (session state, auth)
- JSONB covers semi-structured needs without a second document store
- Best-in-class operational tooling, backups, and managed-service availability
- Team familiarity reduces delivery risk

## Alternatives Considered

### Single PostgreSQL for everything
**Rejected.** Graph queries become recursive CTEs that are slow to write, slow to run, and hard to optimize past a few hops. Knowledge relationships are the product; degrading them to save one database is a bad trade.

### MongoDB (or another document store) as the operational DB
**Rejected.** Weak multi-document transaction support is exactly wrong for session/auth flows where partial failure must roll back cleanly.

### Relational junction tables for knowledge
**Rejected.** Every added hop multiplies joins. Schema evolves into something no one can reason about, and it still can't express graph algorithms.

### SQLite instead of PostgreSQL
**Rejected.** Not viable for a multi-service architecture with concurrent writers and a need for networked access.

### One graph DB for everything (e.g. Neo4j for sessions too)
**Rejected.** Sessions need strong transactional guarantees and mature backup/restore semantics. A general-purpose RDBMS is the lower-risk choice for that workload.

## Consequences

### Positive

- Each workload runs on the engine it's optimized for
- Knowledge MCP inherits the existing OKF/Neo4j tooling rather than building new
- Clear data ownership boundaries map cleanly onto service boundaries
- Postgres JSONB keeps semi-structured operational needs from forcing a fourth store

### Negative / Costs

- **Two systems to operate**: backups, monitoring, credentials, upgrades for each
- **No cross-database transactions**: a knowledge write and a session write in the same logical operation cannot be atomic
- **More connection configuration**: each service declares only the datastore(s) it owns
- Local development requires running two databases (Docker Compose recommended)

### Mitigations

- Design services so cross-store atomicity is never required; use outbox/idempotent-retry patterns if a workflow ever spans both
- Docker Compose file for local dev (Postgres + Neo4j) shipped with the relevant future change, not this one
- Each service connects only to its own database — no service may reach into another's store

## Boundaries (Rules for Future Changes)

1. Knowledge MCP owns Neo4j. No other service writes to it. (The page model and partition are in [ADR 010](/decisions/010-knowledge-store-and-memory.md).)
2. Session Management owns PostgreSQL. No other service writes to it.
3. Cross-service data access happens via service APIs, never direct DB queries.
4. The Connection Manager POC stays in-memory until an audit-retention requirement justifies moving audit logs to Postgres.

## Implementation Notes

This ADR records a decision only. Provisioning work belongs to:

- **Session management change** → adds PostgreSQL, migrations, connection pooling
- **Knowledge MCP change** → adds Neo4j, schema, OKF integration

Neither should introduce the other's database.

## References

- [Database Strategy](/database-strategy.md) — full operational detail
- [Auth Model](/auth-model.md) — session and identity data model
- [ADR 001: Monorepo Structure](/decisions/001-monorepo-structure.md) — where each service lives

## Review History

- **2026-12-13:** Initial decision recorded during project restructure
- **Review scheduled:** When Session Management or Knowledge MCP changes begin, and annually thereafter