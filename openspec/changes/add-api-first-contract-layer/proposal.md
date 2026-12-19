# Add API-First Contract Layer

## Problem

The `add-user-identity-and-beta-access` change implemented HTTP endpoints without an API-first approach. This created a gap between frontend and backend contracts: hand-written TypeScript types on both sides, no single source of truth for request/response shapes, and risk of drift as the codebase grows.

Reference projects (`my-helpers`, `Vektor/vektor-agent`) demonstrate a working pattern: OpenAPI specs → generated DTOs → shared library → anti-corruption layer on server side. We didn't follow this pattern, leading to duplicated type definitions and manual synchronization.

## Proposed Solution

Establish API-first infrastructure with minimal customization to OpenSpec schema:

1. **OpenAPI spec directory**: Create `api/spec/` as the canonical source for HTTP endpoint contracts
2. **Code generation pipeline**: Generate TypeScript types from OpenAPI specs into a shared library (`packages/api-contracts/`)
3. **Anti-corruption layer**: Server-side adapters convert generated DTOs to internal domain commands/queries
4. **Frontend consumption**: Frontend code imports generated types directly, eliminating hand-written duplicates
5. **OpenSpec guidance**: Add lightweight rules to enforce API-first for future changes involving HTTP endpoints

## Scope

**In scope:**
- Set up OpenAPI spec structure for identity endpoints (`/api/auth/*`, `/api/sessions`)
- Configure code generation (openapi-generator-cli or similar) to produce TypeScript interfaces
- Create `packages/api-contracts/` as shared library for generated types
- Retrofit existing identity endpoints to use generated types
- Document the pattern in OpenSpec config so future changes follow it

**Out of scope:**
- Changing existing endpoint behavior (only refactoring type usage)
- Adding new endpoints beyond what identity already provides
- Full OpenAPI documentation site (can defer to later change)

## Benefits

- Single source of truth for API contracts
- Eliminate type drift between frontend and backend
- Catch breaking changes at compile time when spec evolves
- Faster onboarding: new developers see the contract first, then implementation
- Aligns with proven patterns from reference projects

## Risks

- Code generation tooling adds complexity (mitigated by keeping it minimal)
- Generated types may not match all runtime needs (mitigated by anti-corruption layer)
- Migration effort for existing code (mitigated by starting with identity as pilot)

## Success Criteria

- Identity endpoints have OpenAPI spec coverage
- Generated types replace hand-written ones in both frontend and backend
- Build fails if spec and implementation diverge
- Pattern documented in OpenSpec config for future changes