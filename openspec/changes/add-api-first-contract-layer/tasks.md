# Tasks: Add API-First Contract Layer

## Task Group 1: Infrastructure Setup

- [x] 1.1 Create `api/spec/` directory structure for OpenAPI specs. Verify: directory exists and is tracked by git.
- [ ] 1.2 Install openapi-typescript as dev dependency in root package.json. Run: `pnpm add -Dw openapi-typescript`. Verify: command succeeds, package appears in devDependencies.
- [ ] 1.3 Create `packages/api-contracts/package.json` with build scripts (`generate`, `build`). Use workspace name `@my-pi/api-contracts`. Verify: pnpm recognizes the workspace.
- [ ] 1.4 Create `packages/api-contracts/tsconfig.json` extending base config. Set output to `dist/`. Verify: tsc --noEmit passes on empty src/.
- [ ] 1.5 Write `packages/api-contracts/generate.sh` script that runs openapi-typescript on spec files. Make executable. Verify: script runs without error when no specs exist yet (graceful exit).

## Task Group 2: Identity OpenAPI Spec

- [ ] 2.1 Create `api/spec/common.yaml` with shared schemas (Error response, pagination if needed). Define at least the Error schema used across endpoints. Verify: YAML parses correctly with a linter or validator.
- [ ] 2.2 Create `api/spec/identity.yaml` documenting POST `/api/auth/register` endpoint. Include request body (inviteToken, displayName) and response (token, userId). Tag as [identity, auth]. Verify: spec validates against OpenAPI 3.0 schema.
- [ ] 2.3 Add POST `/api/auth/login` to identity.yaml. Document request/response shapes matching current implementation. Verify: spec covers all fields returned by actual endpoint.
- [ ] 2.4 Add GET `/api/auth/me` to identity.yaml. Document authenticated user info response. Verify: matches what server actually returns.
- [ ] 2.5 Add DELETE `/api/sessions?userId=X` to identity.yaml. Document query parameter and bulk revoke response. Verify: matches implementation behavior.
- [ ] 2.6 Bundle specs using redocly or manual $ref resolution. Output to single file for code generation. Verify: bundled spec contains all referenced schemas inline.

## Task Group 3: Code Generation Pipeline

- [ ] 3.1 Configure openapi-typescript in generate.sh to output to `packages/api-contracts/src/generated/identity.ts`. Run script. Verify: TypeScript file created with type definitions.
- [ ] 3.2 Generate types for common.yaml to `packages/api-contracts/src/generated/common.ts`. Verify: Error type exported correctly.
- [ ] 3.3 Create barrel export in `packages/api-contracts/src/index.ts` re-exporting generated types. Verify: import works from consuming package.
- [ ] 3.4 Build api-contracts package (`pnpm --filter @my-pi/api-contracts build`). Verify: dist/ contains compiled .js and .d.ts files.
- [ ] 3.5 Add prebuild hook to root package.json if needed. Ensure `pnpm install` triggers generation or documents manual step. Verify: clean clone can build successfully.

## Task Group 4: Frontend Refactoring

- [ ] 4.1 Update `services/agent-session/package.json` to depend on `@my-pi/api-contracts`. Run `pnpm install`. Verify: dependency resolves in workspace.
- [ ] 4.2 Replace hand-written LoginRequest type in `services/agent-session/src/web/login.ts` with generated type from api-contracts. Use satisfies keyword. Verify: tsc --noEmit passes, runtime behavior unchanged.
- [ ] 4.3 Replace any other hand-written API types in frontend code (chat-core.ts, webauthn.ts) with generated types. Verify: no duplicate type definitions remain.
- [ ] 4.4 Test login flow end-to-end with IDENTITY_ENABLED=false. Verify: UI loads, form submits, no TypeScript errors. (Note: Full WebAuthn test requires live identity setup).

## Task Group 5: Server Anti-Corruption Layer

- [ ] 5.1 Create `services/agent-session/src/contracts/to-command.ts` with converter functions for register endpoint. Import generated DTO types. Verify: tsc compiles converters without error.
- [ ] 5.2 Add validation logic to converters (check required fields, type guards). Return typed errors for invalid input. Verify: unit tests cover valid and invalid cases.
- [ ] 5.3 Update auth-routes.ts handler to use converter function instead of raw request parsing. Ensure response shape matches spec. Verify: integration test hits endpoint and validates response structure.
- [ ] 5.4 Create `to-response.ts` converter for formatting internal results as API responses. Use in all auth endpoints. Verify: responses match OpenAPI spec exactly.
- [ ] 5.5 Apply same pattern to login, me, and sessions endpoints. Verify: all endpoints use converters consistently.

## Task Group 6: Testing & Validation

- [ ] 6.1 Write integration test that starts server, hits each auth endpoint with typed client, validates response shape matches spec. Verify: test passes with IDENTITY_ENABLED=true and false.
- [ ] 6.2 Add CI check script that regenerates types and diffs against committed versions. Fail if divergence detected. Document in README. Verify: script catches intentional spec changes vs accidental drift.
- [ ] 6.3 Update existing unit tests to use generated types where applicable. Remove redundant type definitions from test files. Verify: all tests pass, no type errors.
- [ ] 6.4 Manual smoke test: run full identity flow (mint invite → register → authenticate → send message) with new type system. Verify: no regressions, TypeScript provides autocomplete for API fields.

## Task Group 7: Documentation & OpenSpec Customization

- [ ] 7.1 Update `openspec/config.yaml` rules section to mention API-first approach for HTTP endpoint changes. Keep it lightweight (one bullet point). Verify: config yaml parses correctly.
- [ ] 7.2 Create `docs/api-first.md` explaining the pattern, directory structure, and how to add new endpoints. Link from docs/index.md. Verify: page builds, links resolve.
- [ ] 7.3 Add comment header to generated files noting they're auto-generated and should not be edited manually. Verify: comment appears in output.
- [ ] 7.4 Update `docs/identity-service.md` to reference the OpenAPI spec location and generated types package. Verify: cross-links work.
- [ ] 7.5 Commit everything with clear message explaining the API-first infrastructure addition. Push branch for review. Verify: CI passes, PR created.

## Verification Checklist

Before marking complete:
- [ ] All 7 task groups finished
- [ ] `pnpm build` succeeds from clean state
- [ ] `tsc --noEmit` passes across entire monorepo
- [ ] All existing tests pass (294/294 baseline maintained)
- [ ] Integration test validates spec matches implementation
- [ ] Documentation updated and linked
- [ ] OpenSpec config customized for future changes