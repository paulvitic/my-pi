# Design

## Context

The browser control POC validated WebSocket-based agent-to-browser communication. Current structure is flat (`src/server/`, `src/extension/`, `src/shared/`). Documentation is scattered across ad-hoc markdown files. Future architecture requires multiple services (session management, knowledge MCP, browser control) with shared types and packages.

See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**
- Establish pnpm monorepo structure that scales to multi-service architecture
- Consolidate documentation into `docs/` with ADR-style decision records
- Move POC code to long-term service locations without breaking functionality
- Update OpenSpec config to reference `docs/` for future artifact generation
- Provide clear foundation for subsequent changes (session management, knowledge MCP)

**Non-Goals:**
- Implementing new features (session management, knowledge vault, etc.)
- Changing runtime behavior of the browser control POC
- Setting up CI/CD or deployment infrastructure
- Creating API contracts for future services (that's for later changes)

## Decisions

### 1. Monorepo Structure: pnpm workspaces

**Decision**: Use pnpm workspaces with `services/`, `packages/`, `api/`, `apps/` directories.

**Rationale**: 
- the pattern was already in use successfully in another (private) project
- pnpm is fast, efficient with disk space
- Clear separation: services = deployable units, packages = shared code, api = contracts, apps = frontends

**Alternatives considered**:
- Nx/Turborepo: More features but heavier setup, overkill for current scale
- Single package with folders: Loses dependency isolation, harder to extract services later

### 2. Documentation Location: `docs/` with ADRs

**Decision**: Create `docs/` folder with architecture docs and `docs/decisions/` for ADR-style records.

**Rationale**:
- Natural home for project knowledge
- Can reference from any OpenSpec change
- Consolidates scattered markdown files
- Clear separation: docs = knowledge, changes = work

**Alternatives considered**:
- Umbrella OpenSpec change: Semantically wrong (changes are meant to be implemented)
- Wiki vault: Cross-project knowledge belongs there, not project-specific architecture

### 3. POC Code Migration: Service + Package split

**Decision**: 
- `src/server/` → `services/connection-manager/` (WebSocket server, pairing, audit)
- `src/extension/` → `packages/browser-extension/` (Chrome extension code)
- `src/shared/` → `packages/types/` (shared message types)

**Rationale**:
- Connection manager is a long-running service that manages WebSocket connections
- Browser control MCP (future) will be a separate service that proxies to connection manager
- Extension code is reusable package, not a service
- Shared types belong in packages

**Alternatives considered**:
- Keep as single service: Doesn't match the multi-service architecture vision
- Immediate MCP wrapper: Premature, add when building actual MCP integration

### 4. OpenSpec Config Update: Add context section

**Decision**: Update `openspec/config.yaml` with `context` referencing `docs/` for future artifact generation.

**Rationale**:
- Future changes can reference architecture docs
- Ensures consistency across changes
- Documents key constraints (database choice, auth model)

### 5. Database Strategy: Document but don't implement

**Decision**: Capture database strategy decision (Neo4j for knowledge, Postgres for operational data) in `docs/decisions/` but don't set up databases yet.

**Rationale**:
- This change is about structure, not implementation
- Database setup belongs in future changes (knowledge MCP, session management)
- Documenting the decision now ensures future changes follow the plan

## Risks / Trade-offs

**Risk**: File moves break existing tests/scripts  
→ **Mitigation**: Update package.json scripts, run tests after move, fix import paths

**Risk**: Git history appears broken (deletes + adds instead of renames)  
→ **Mitigation**: Use `git mv` to preserve history, or accept that restructure commits are inherently noisy

**Risk**: Documentation drifts from code  
→ **Mitigation**: Add note in docs/README.md that docs should be updated when architecture changes

**Trade-off**: More directories = more complex initial structure  
→ **Accept**: Complexity is justified by multi-service future; better than re-restructuring later

## Migration Plan

1. Create monorepo scaffolding (pnpm-workspace.yaml, root package.json, tsconfig.base.json)
2. Create directory structure (services/, packages/, api/, apps/, docs/)
3. Move POC code using `git mv` to preserve history
4. Update imports and package.json scripts
5. Consolidate documentation files into docs/
6. Write initial architecture docs from exploration
7. Update openspec/config.yaml with context section
8. Update README.md with project overview
9. Run tests to verify nothing broke
10. Commit with clear message about restructuring

**Rollback**: Revert commit, restore original structure. No data loss since this is file moves only.

## Open Questions

None — all decisions are resolved for this restructuring change. Future questions (specific database schemas, API contracts, auth implementation) will be answered in subsequent changes.