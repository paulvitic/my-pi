# ADR 001: Monorepo Structure with pnpm Workspaces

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

1. **Performance:** pnpm is faster than npm/yarn for monorepos due to content-addressable storage
2. **Disk efficiency:** Shared dependencies stored once, hardlinked across packages
3. **Strict dependency resolution:** Prevents phantom dependencies (packages can only use declared deps)
4. **Workspace protocol:** Native support for internal package references (`workspace:*`)
5. **Familiar pattern:** Similar to vektor-agent and other successful projects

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

**Decision:** Revisit when project exceeds 15-20 packages or needs advanced caching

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

Dependencies determine build order:
1. `packages/types` (no internal dependencies)
2. `packages/browser-extension` (depends on types)
3. `services/connection-manager` (depends on types)
4. Future services follow same pattern

pnpm handles this automatically based on dependency graph.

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
- **Review scheduled:** Q2 2027 (evaluate if tools like Nx become necessary)

---

**Related Documents:**
- [Architecture Overview](../architecture.md)
- [Database Strategy](../database-strategy.md)
- [Project README](../../README.md)