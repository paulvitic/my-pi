# Database Strategy

## Decision

Use a **polyglot persistence** approach with two specialized databases:

1. **Neo4j** - For knowledge graph and semantic relationships
2. **PostgreSQL** - For operational data and session management

## Rationale

### Why Not a Single Database?

The platform has two fundamentally different data access patterns:

1. **Knowledge retrieval:** Graph traversals, semantic search, relationship queries
2. **Operational data:** ACID transactions, relational queries, session state

Forcing both into one database would compromise performance and developer experience.

### Neo4j for Knowledge

**Use cases:**
- Knowledge graph storage (entities, concepts, relationships)
- Semantic search over interconnected knowledge
- Graph algorithms (path finding, centrality, clustering)
- OKF (Open Knowledge Framework) compatibility

**Why Neo4j:**
- Native graph storage optimized for relationship traversal
- Cypher query language is expressive for graph patterns
- Existing integration with OKF knowledge skill
- Strong community and tooling for graph databases

**Alternatives considered:**
- **PostgreSQL with JSONB:** Possible but awkward for deep graph queries
- **Document DB (MongoDB):** Poor fit for relationship-heavy data
- **Relational with junction tables:** Complexity explodes with multi-hop queries

### PostgreSQL for Operational Data

**Use cases:**
- User sessions and authentication state
- Audit logs with complex querying requirements
- Service configuration and metadata
- Transactional data requiring ACID guarantees

**Why PostgreSQL:**
- Battle-tested reliability and ACID compliance
- Rich querying capabilities (JSONB for semi-structured data)
- Excellent tooling and ecosystem
- Easy to operate and scale vertically

**Alternatives considered:**
- **MySQL:** Similar capabilities but PostgreSQL's JSONB is superior
- **MongoDB:** Lack of strong transaction support for critical operations
- **SQLite:** Too limited for multi-service architecture

## Data Flow Patterns

### Knowledge MCP Service
```
AI Agent → MCP Tool Call → Neo4j Query → Results → AI Agent
```

**Access pattern:** Read-heavy, graph traversals, semantic search

### Session Management Service
```
User Action → API Request → Postgres Transaction → State Update → Response
```

**Access pattern:** Write-heavy, ACID transactions, relational queries

### Connection Manager (Current POC)
```
Command → In-Memory State → Audit Log (in-memory)
```

**Future:** May persist audit logs to PostgreSQL for long-term retention

## Migration Path

### Phase 1: POC (Current)
- **No databases required**
- All state in-memory
- Validates WebSocket and extension patterns

### Phase 2: Session Management
- **Add PostgreSQL**
- Session persistence and recovery
- User authentication state
- Audit log persistence (optional)

### Phase 3: Knowledge MCP
- **Add Neo4j**
- Knowledge graph storage
- Semantic search capabilities
- Integration with OKF skill

### Phase 4: Production Hardening
- **Replication and backups**
- **Connection pooling**
- **Performance optimization**
- **Monitoring and alerting**

## Operational Considerations

### Development Environment

**Option A: Docker Compose (Recommended)**
```yaml
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_DB: mypi_dev
    ports:
      - "5432:5432"
  
  neo4j:
    image: neo4j:5
    environment:
      NEO4J_AUTH: neo4j/password
    ports:
      - "7474:7474"
      - "7687:7687"
```

**Option B: Local Installation**
- Install PostgreSQL and Neo4j locally
- Manage versions manually
- More control but higher maintenance overhead

### Production Deployment

**PostgreSQL:**
- Managed service (AWS RDS, Google Cloud SQL, etc.) or self-hosted
- Automated backups and point-in-time recovery
- Read replicas for scaling reads
- Connection pooling via PgBouncer

**Neo4j:**
- Neo4j Aura (managed) or self-hosted cluster
- Causal clustering for high availability
- Separate read replicas for analytics
- Backup to object storage

## Security Considerations

### Data Encryption
- **At rest:** Database-level encryption (Postgres TDE, Neo4j encryption)
- **In transit:** TLS for all database connections
- **Credentials:** Never store in code; use secrets management

### Access Control
- **Principle of least privilege:** Each service gets minimal required permissions
- **Separate databases:** Knowledge and operational data isolated
- **Audit logging:** All database access logged for security review

### Sensitive Data
- **No credentials in database:** Browser extension handles sensitive data in-memory only
- **Encrypted fields:** PII encrypted at application layer before storage
- **Data retention:** Define and enforce retention policies

## Performance Targets

### PostgreSQL
- **Query latency:** < 10ms for indexed queries
- **Transaction throughput:** 1000+ TPS for session operations
- **Connection count:** Support 100+ concurrent connections

### Neo4j
- **Graph traversal:** < 50ms for 3-hop queries
- **Semantic search:** < 200ms for knowledge retrieval
- **Write throughput:** 500+ writes/second for knowledge updates

## Monitoring and Observability

### Metrics to Track
- Query latency (p50, p95, p99)
- Connection pool utilization
- Transaction success rate
- Database size growth
- Index hit rates

### Alerting Thresholds
- Query latency > 100ms (p95)
- Connection pool > 80% utilized
- Error rate > 1%
- Disk usage > 80%

## Related Documentation

- [Architecture Overview](architecture.md) - System design context
- [ADR: Database Choice](decisions/002-database-choice.md) - Formal decision record
- [Auth Model](auth-model.md) - Identity and session management

---

**Note:** This strategy should be reviewed quarterly as the platform evolves. Major changes to data access patterns may require revisiting this decision.