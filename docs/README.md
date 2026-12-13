# Documentation

This directory contains project documentation, architecture decisions, and technical guides.

## Contents

### Project Documentation
- **[Browser Control POC](browser-control.md)** - Complete documentation of the WebSocket-based browser control proof-of-concept
- **[Troubleshooting Guide](troubleshooting.md)** - Common issues and solutions for development and testing

### Architecture & Design
- **[Architecture Overview](architecture.md)** - High-level system design and multi-service vision *(to be created)*
- **[Database Strategy](database-strategy.md)** - Neo4j + Postgres decision rationale *(to be created)*
- **[Auth Model](auth-model.md)** - User/agent identity approach and IdP integration *(to be created)*

### Decision Records (ADRs)
The `decisions/` directory contains Architecture Decision Records documenting key technical choices:

- **[001-monorepo-structure.md](decisions/001-monorepo-structure.md)** - Why we chose pnpm workspaces with services/packages/apps structure
- **[002-database-choice.md](decisions/002-database-choice.md)** - Database strategy: Neo4j for knowledge, Postgres for operational data
- **[003-browser-control-evolution.md](decisions/003-browser-control-evolution.md)** - Connection manager + MCP split architecture

## Documentation Principles

1. **Keep docs close to code** - Architecture docs live in the repo, not external wikis
2. **Document decisions, not just outcomes** - ADRs capture the "why" behind choices
3. **Update docs with changes** - When architecture changes, update the relevant docs
4. **Link from OpenSpec** - Future changes can reference these docs for context

## Contributing

When making significant architectural changes:
1. Create or update relevant documentation in this directory
2. Add an ADR if the change involves a major technical decision
3. Update the index above to link to new documents
4. Reference the docs in your OpenSpec change proposal

---

**Note:** This documentation should be updated when the architecture evolves. The goal is to keep it current and useful for future development.