# Tasks

## 1. Monorepo Scaffolding

- [x] 1.1 Create pnpm-workspace.yaml with services/*, packages/*, apps/* patterns and verify `pnpm list` shows workspace structure
- [x] 1.2 Update root package.json with workspace scripts (build, test, dev) and verify `pnpm run build` runs without errors
- [x] 1.3 Create tsconfig.base.json with shared TypeScript config and verify each package can extend it
- [x] 1.4 Create .mise.toml with node/pnpm versions and verify `mise install` completes successfully

## 2. Directory Structure Creation

- [x] 2.1 Create services/, packages/, api/, apps/, docs/ directories and verify they exist with correct permissions
- [x] 2.2 Create docs/decisions/ subdirectory for ADR-style records and verify structure
- [x] 2.3 Add .gitkeep files to empty directories if needed for git tracking

## 3. POC Code Migration

- [x] 3.1 Move src/server/ to services/connection-manager/ using git mv and verify git status shows renames
- [x] 3.2 Move src/extension/ to packages/browser-extension/ using git mv and verify extension still loads in Chrome
- [x] 3.3 Move src/shared/ to packages/types/ using git mv and verify import paths updated correctly
- [x] 3.4 Update services/connection-manager/package.json with correct name and dependencies
- [x] 3.5 Create packages/types/package.json for shared type definitions
- [x] 3.6 Update all import paths in moved files and verify TypeScript compilation succeeds

## 4. Build and Test Updates

- [x] 4.1 Update root package.json scripts to work with new structure (test, start:server, etc.) and verify `npm test` passes all 30 tests
- [x] 4.2 Update services/connection-manager/package.json scripts for standalone operation
- [x] 4.3 Verify WebSocket server starts correctly with `pnpm run dev` from connection-manager directory
- [x] 4.4 Run end-to-end demo with `node tests/e2e-demo.js` and verify it completes successfully

## 5. Documentation Consolidation

- [x] 5.1 Move IMPLEMENTATION_SUMMARY.md content into docs/browser-control.md (POC section) and verify no information lost
- [x] 5.2 Consolidate PORT_FIX.md, SHUTDOWN_FIX.md into docs/troubleshooting.md or fold into relevant docs
- [x] 5.3 Move TROUBLESHOOTING.md to docs/troubleshooting.md and verify content is accessible
- [x] 5.4 Delete original ad-hoc markdown files after consolidation and verify git status shows deletions
- [x] 5.5 Create docs/README.md with links to all documentation and verify it renders correctly

## 6. Architecture Documentation

- [x] 6.1 Create docs/architecture.md with high-level system design diagram and verify it captures the multi-service vision
- [x] 6.2 Create docs/database-strategy.md documenting Neo4j + Postgres decision and verify rationale is clear
- [x] 6.3 Create docs/auth-model.md documenting user/agent identity approach and verify it covers IdP integration
- [x] 6.4 Create docs/decisions/001-monorepo-structure.md as ADR for monorepo decision
- [x] 6.5 Create docs/decisions/002-database-choice.md as ADR for database strategy
- [x] 6.6 Create docs/decisions/003-browser-control-evolution.md as ADR for connection manager + MCP split

## 7. OpenSpec Config Update

- [x] 7.1 Update openspec/config.yaml with context section referencing docs/ and verify `openspec instructions proposal` includes the context
- [x] 7.2 Add rules for proposal artifact to reference architecture docs
- [x] 7.3 Verify future changes can access docs/ through OpenSpec workflow

## 8. README Update

- [x] 8.1 Rewrite README.md with project overview instead of POC focus and verify it links to docs/
- [x] 8.2 Add quick start section showing how to run the restructured project
- [x] 8.3 Add section explaining the monorepo structure and where to find documentation
- [x] 8.4 Verify all links in README.md are valid

## 9. Verification and Cleanup

- [ ] 9.1 Run full test suite and verify all 30 tests pass with new structure
- [ ] 9.2 Start WebSocket server manually and verify extension can pair and execute commands
- [ ] 9.3 Check git history shows file moves (not deletes + adds) using git log --follow
- [ ] 9.4 Remove any unused files or empty directories left after migration
- [ ] 9.5 Commit all changes with clear message about restructuring and verify commit history is clean

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Create subsequent changes for session management service, knowledge MCP, and browser control MCP wrapper based on this foundation.