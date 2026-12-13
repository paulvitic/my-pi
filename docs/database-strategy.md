---
type: Reference
title: "Database Strategy"
tags: [my-pi]
status: stable
---

# Database Strategy

> **Status:** Decision recorded, not yet implemented. No database is set up in this
> repository. Specific schemas, connection handling, and operational tuning are
> deferred to the changes that implement them.
>
> **Sources:** [design.md §5](../openspec/changes/archive/2026-12-13-project-restructure-and-documentation/design.md),
> [proposal.md](../openspec/changes/archive/2026-12-13-project-restructure-and-documentation/proposal.md)

## Decision

Use a **polyglot persistence** approach with two specialized databases:

1. **Neo4j** - For knowledge graph and semantic relationships
2. **PostgreSQL** - For operational data and session management

Captured in [ADR 002](/decisions/002-database-choice.md). The decision is recorded now so
future changes follow the plan; **setting up either database is out of scope** for the
restructuring change that produced this document.

## Rationale

The platform has two fundamentally different data access patterns:

1. **Knowledge retrieval:** Graph traversals, semantic search, relationship queries
2. **Operational data:** ACID transactions, relational queries, session state

Forcing both into one store would compromise both.

### Neo4j for Knowledge

- Knowledge graph storage (entities, concepts, relationships)
- Semantic search over interconnected knowledge
- OKF compatibility — the vault format is graph-shaped by design

Native graph storage suits relationship traversal better than a relational schema with
junction tables, where multi-hop query complexity grows quickly.

### PostgreSQL for Operational Data

- User sessions and authentication state
- Audit logs requiring complex querying
- Transactional data needing ACID guarantees
- JSONB covers semi-structured payloads without a second store

## What Is Deliberately Not Decided Here

These are open questions for future changes, not decisions. They are listed so nobody
treats an earlier draft's guesses as settled:

- Database schemas and indexes
- Connection pooling, replication, and backup strategy
- Hosting (managed vs self-hosted) and dev-environment setup
- Performance targets and alerting thresholds
- Encryption-at-rest and field-level encryption choices
- Data retention policy

The restructuring change's `design.md` states this directly: database setup belongs to
future changes (knowledge MCP, session management), and "specific database schemas"
remain open questions.

## Related Documentation

- [Architecture Overview](/architecture.md) - System design context
- [ADR: Database Choice](/decisions/002-database-choice.md) - Formal decision record