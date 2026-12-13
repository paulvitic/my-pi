---
type: Reference
title: "ADR 001: Monorepo Structure with pnpm Workspaces"
tags: [my-pi]
status: stable
---

# ADR 001: Monorepo Structure with pnpm Workspaces

> **Provenance:** The decision, directory layout, and the pnpm-workspace choice are taken
> from [design.md §1](../../openspec/changes/project-restructure-and-documentation/design.md).
> Analysis below that section marked *(supplementary)* was added during documentation and
> was not part of the recorded decision.

## Status

✅ Accepted

## Date

2026-12-13

## Context

The project is evolving from a single proof-of-concept into a multi-service platform comprising:
- Connection Manager service (WebSocket server for browser control)
- Browser extension package (Chrome MV3)
- Future services: Session management, Knowledge MCP, Browser Control MCP
- Shared type definitions used across services

We need a structure that supports:
- Independent development and deployment of services
- Shared code without duplication
- Clear boundaries between components
- Efficient dependency management
- Easy onboarding for new contributors

## Decision

Use **pnpm workspaces** with the following directory structure:

```
my-pi/
├── services/           # Deployable units (microservices)
│   └── connection-manager/
├── packages/           # Shared libraries and code
│   ├── types/
│   └── browser-extension/
├── api/                # API contracts and schemas (future)
├── apps/               # Frontend applications (future)
└── docs/               # Documentation
```

### Workspace Configuration

**Root package.json:**
```json
{
  "name": "my-pi",
  "private": true,
  "workspaces": [
    "services/*",
    "packages/*",
    "apps/*"
  ]
}
```

**pnpm-workspace.yaml:**
```yaml
packages:
  - 'services/*'
  - 'packages/*'
  - 'apps/*'
```

## Rationale

### Why pnpm Workspaces?

Recorded in design.md:

- vektor-agent already uses this pattern successfully
- pnpm is fast and efficient with disk space
- Clear separation: services = deployable units, packages = shared code,
  api = contracts, apps = frontends

*(Supplementary — not in design.md):* content-addressable storage, hardlink deduplication,
phantom-dependency prevention, and the `workspace:*` protocol are general properties of
pnpm workspaces rather than project-specific rationale.

### Why This Directory Structure?

**`services/` - Deployable Units**
- Each service can be built, tested, and deployed independently
- Clear ownership and responsibility boundaries
- Scales to microservices architecture without restructuring
- Examples: connection-manager, session-service, knowledge-mcp

**`packages/` - Shared Code**
- Libraries used by multiple services
- Type definitions, utilities, shared business logic
- Not independently deployable
- Examples: types, browser-extension, common-utils

**`api/` - Contracts (Future)**
- OpenAPI specs, GraphQL schemas, protobuf definitions
- Single source of truth for API contracts
- Generated clients for different languages
- Currently empty, reserved for future use

**`apps/` - Frontends (Future)**
- Web applications, dashboards, admin interfaces
- Separate from backend services
- Examples: admin-dashboard, user-portal

**`docs/` - Documentation**
- Architecture docs, ADRs, guides
- Ke close to code for discoverability
- Referenced from OpenSpec changes

### Alternatives Considered

#### 1. Nx or Turborepo
**Pros:**
- Advanced caching and task orchestration
- Dependency graph visualization
- Plugin ecosystem

**Cons:**
- Heavier setup and configuration
- Additional abstraction layer
- Overkill for current scale (< 10 packages)
- Learning curve for new contributors

**Decision:** Revisit at larger scale or when advanced caching is needed.

*(Supplementary)* The "15-20 packages" figure is an invented threshold with no basis in
any artifact; treat it as a rough heuristic, not a committed trigger.

#### 2. Single Package with Folders
**Pros:**
- Simpler initial structure
- Less tooling overhead

**Cons:**
- Loses dependency isolation
- Harder to extract services later
- Unclear boundaries between components
- All code shares same dependencies (version conflicts)

**Decision:** Monorepo from start prevents future migration pain

#### 3. Separate Repositories
**Pros:**
- Maximum isolation
- Independent versioning and release cycles

**Cons:**
- Code duplication (shared types, utilities)
- Complex cross-repo coordination
- Harder to enforce consistency
- CI/CD complexity increases exponentially

**Decision:** Monorepo maintains cohesion while allowing independence

#### 4. Lerna (Legacy)
**Pros:**
- Mature monorepo tool
- Independent versioning support

**Cons:**
- Being superseded by Nx/Turborepo
- Less active development
- pnpm workspaces is simpler and sufficient

**Decision:** pnpm workspaces provides needed features without extra tools

## Consequences

### Positive

1. **Clear separation of concerns:** Services vs packages distinction is explicit
2. **Independent deployment:** Each service can be versioned and deployed separately
3. **Shared code without duplication:** Types and utilities available to all services
4. **Efficient builds:** pnpm's caching and linking reduce build times
5. **Easy refactoring:** Moving code between packages is straightforward
6. **Team scalability:** Multiple teams can work on different services concurrently

### Negative

1. **Initial complexity:** More directories and configuration than single package
2. **Tooling requirement:** Contributors must understand pnpm workspaces
3. **Build orchestration:** Need scripts to coordinate builds across packages
4. **Version alignment:** Internal packages must maintain compatibility

### Mitigations

1. **Documentation:** Comprehensive README explaining structure and workflows
2. **Onboarding guide:** Step-by-step setup instructions for new contributors
3. **Build scripts:** Root-level scripts that orchestrate workspace builds
4. **CI/CD templates:** Pre-configured pipelines for automated testing/deployment

## Implementation Notes

### Package Naming Convention

All internal packages use the `@my-pi/` scope:
- `@my-pi/connection-manager`
- `@my-pi/types`
- `@my-pi/browser-extension`

This prevents naming collisions with public npm packages and makes dependencies clear.

### Dependency Management

**Internal dependencies:**
```json
{
  "dependencies": {
    "@my-pi/types": "workspace:*"
  }
}
```

The `workspace:*` protocol ensures we always use the local version during development.

**External dependencies:**
- Managed at package level (not hoisted)
- Version conflicts resolved per-package
- Shared devDependencies can be hoisted to root if needed

### Build Order

Intended dependency direction:
1. `packages/types` (no internal dependencies)
2. `services/connection-manager` (depends on types)

`packages/browser-extension` currently declares **no** dependency on `@my-pi/types` — it
is standalone. Add that link only if the extension genuinely consumes shared types;
otherwise leave it out rather than documenting an aspiration.

pnpm handles ordering automatically from the declared dependency graph.

### Testing Strategy

**Unit tests:** Run within each package independently
**Integration tests:** Cross-package tests in dedicated test suite
**E2E tests:** Full system tests from root level

Test scripts aggregate via root package.json:
```json
{
  "scripts": {
    "test": "pnpm -r run test"
  }
}
```

## Migration Plan

### Phase 1: Initial Restructure ✅ (Current Change)
- Create workspace configuration
- Move POC code to new structure
- Update import paths
- Verify all tests pass

### Phase 2: Add New Services (Future)
- Create session-management service
- Create knowledge-mcp service
- Establish service templates and patterns

### Phase 3: Extract Shared Code (Ongoing)
- Identify common utilities across services
- Move to appropriate packages
- Maintain backward compatibility during transition

### Phase 4: CI/CD Enhancement (Future)
- Package-specific build pipelines
- Automated publishing of internal packages
- Deployment automation per service

## References

- [pnpm Workspaces Documentation](https://pnpm.io/workspaces)
- [Nx Monorepo](https://nx.dev/) (alternative considered)
- [Turborepo](https://turbo.build/) (alternative considered)
- vektor-agent monorepo structure (reference implementation)

## Review History

- **2026-12-13:** Initial decision made during project restructure
- **Review scheduled:** when package count or caching needs make Nx/Turborepo worthwhile

---

**Related Documents:**
- [Architecture Overview](/architecture.md)
- [Database Strategy](/database-strategy.md)
- [Project README](../../README.md)