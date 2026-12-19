# Design: API-First Contract Layer

## Architecture Overview

```
api/spec/identity.yaml          ← Canonical OpenAPI spec (source of truth)
         ↓
packages/api-contracts/         ← Generated TypeScript interfaces + client stubs
  ├── src/generated/            ← Auto-generated from spec (don't edit)
  └── src/index.ts              ← Barrel export for consumers
         ↓
    ┌────┴────┐
    ↓         ↓
Frontend    Backend (agent-session service)
uses types  anti-corruption layer converts DTOs → domain commands
```

## Directory Structure

```
my-pi/
├── api/
│   └── spec/
│       ├── identity.yaml        # Identity endpoints (auth, sessions)
│       └── common.yaml          # Shared schemas (errors, pagination)
├── packages/
│   └── api-contracts/
│       ├── package.json
│       ├── tsconfig.json
│       ├── generate.sh          # Runs openapi-generator-cli
│       ├── openapitools.json    # Generator config
│       └── src/
│           ├── generated/       # Auto-generated (gitignored or committed?)
│           └── index.ts         # Re-exports generated types
└── services/
    └── agent-session/
        └── src/
            └── contracts/       # Anti-corruption layer
                ├── to-command.ts    # DTO → internal command converters
                └── to-response.ts   # Internal result → DTO converters
```

## Tool Selection

### Option A: openapi-generator-cli (used by reference projects)

**Pros:**
- Proven in both `my-helpers` and `vektor-agent`
- Supports TypeScript via axios-based generator
- Generates full client + server stubs if needed
- Well-maintained, active community

**Cons:**
- Heavyweight (Java dependency via npm wrapper)
- Generated code can be verbose and hard to customize
- Template customization requires learning Handlebars

### Option B: openapi-typescript (lighter weight)

**Pros:**
- Pure TypeScript, no Java dependency
- Generates just the types (no client/server stubs)
- Simpler output, easier to customize
- Active maintenance

**Cons:**
- Less battle-tested than openapi-generator-cli
- Doesn't generate runtime validation or client code

### Decision: **Option B (openapi-typescript)** for my-pi

Rationale:
- Household scale doesn't need heavyweight tooling
- We already have HTTP handling logic; we only need type safety
- TypeScript-native fits our "packages-first" philosophy
- Can add openapi-generator-cli later if we need client generation

## OpenAPI Spec Strategy

### Split by bounded context (like vektor-agent)

Start with one file per service domain:
- `identity.yaml` — All `/api/auth/*` and `/api/sessions` endpoints
- Future: `chat.yaml`, `knowledge.yaml`, etc.

### Use `$ref` for shared schemas

Create `common.yaml` for reusable components:
```yaml
components:
  schemas:
    Error:
      type: object
      properties:
        error:
          type: string
      required: [error]
```

### Tag endpoints for filtering

Use tags to group operations (allows selective generation):
```yaml
paths:
  /api/auth/register:
    post:
      tags: [identity, auth]
      operationId: registerPasskey
```

## Code Generation Pipeline

### generate.sh script

```bash
#!/bin/bash
set -e

# Generate types from OpenAPI specs
npx openapi-typescript api/spec/identity.yaml \
  --output packages/api-contracts/src/generated/identity.ts

npx openapi-typescript api/spec/common.yaml \
  --output packages/api-contracts/src/generated/common.ts

echo "✓ Generated TypeScript types from OpenAPI specs"
```

### package.json scripts

```json
{
  "scripts": {
    "generate": "./generate.sh",
    "build": "pnpm run generate && tsc",
    "predev": "pnpm run generate"
  }
}
```

## Anti-Corruption Layer Pattern

The server receives generated DTOs and converts them to internal domain commands:

```typescript
// services/agent-session/src/contracts/to-command.ts
import type { paths } from '@my-pi/api-contracts';

type RegisterRequest = paths['/api/auth/register']['post']['requestBody']['content']['application/json'];
type RegisterResponse = paths['/api/auth/register']['post']['responses']['200']['content']['application/json'];

export function dtoToRegisterCommand(dto: RegisterRequest): RegisterCommand {
  return {
    displayName: dto.displayName,
    credential: dto.credential, // WebAuthn credential object
  };
}

export function commandResultToDto(result: RegisterResult): RegisterResponse {
  return {
    token: result.sessionToken,
    userId: result.userId,
  };
}
```

This isolates the domain logic from wire format changes. If the API contract evolves, only the converter functions change — not the core business logic.

## Frontend Consumption

Frontend imports generated types directly:

```typescript
// services/agent-session/src/web/login.ts
import type { paths } from '@my-pi/api-contracts';

type LoginRequest = paths['/api/auth/login']['post']['requestBody']['content']['application/json'];
type LoginResponse = paths['/api/auth/login']['post']['responses']['200']['content']['application/json'];

async function loginWithPasskey(inviteToken: string, displayName: string): Promise<LoginResponse> {
  const response = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ inviteToken, displayName } satisfies LoginRequest),
  });
  return response.json() as Promise<LoginResponse>;
}
```

Type safety enforced at compile time via `satisfies` keyword.

## Migration Strategy for Identity Endpoints

### Phase 1: Write OpenAPI spec

Document existing endpoints in `api/spec/identity.yaml`:
- POST `/api/auth/register`
- POST `/api/auth/login`
- GET `/api/auth/me`
- DELETE `/api/sessions?userId=X`

### Phase 2: Generate types and install package

Run code generation, publish to workspace:
```bash
pnpm --filter @my-pi/api-contracts build
```

### Phase 3: Refactor frontend

Replace hand-written types with generated ones in:
- `services/agent-session/src/web/login.ts`
- `services/agent-session/src/web/chat-core.ts` (if it makes API calls)

### Phase 4: Add anti-corruption layer on server

Create converter functions in `services/agent-session/src/contracts/`:
- Validate incoming requests against expected shape
- Convert to internal command format
- Return responses in expected shape

### Phase 5: Update tests

Ensure tests use generated types where applicable. Add integration test that validates spec matches implementation.

## OpenSpec Config Customization

Add lightweight rule to `openspec/config.yaml`:

```yaml
rules:
  proposal:
    - If the change adds or modifies HTTP endpoints, include an OpenAPI spec update in the plan
    - Reference api/spec/ as the source of truth for API contracts
    - Note which generated types will be affected in design.md
```

This nudges future changes toward API-first without enforcing it rigidly.

## Testing Strategy

### Unit tests
- Converter functions tested with sample DTOs
- Type assertions using `satisfies` catch mismatches at compile time

### Integration test
- Start server with generated types
- Hit endpoints with curl/fetch using typed clients
- Verify response shapes match spec

### CI check (future)
- Run `pnpm generate && git diff --exit-code` to ensure specs and generated types are in sync
- Fail build if someone edits generated files directly

## Future Extensions

Once this pattern is proven with identity:
1. Add chat history endpoints to `api/spec/chat.yaml`
2. Generate client SDK for external integrations (if needed)
3. Add request/response validation middleware using generated schemas
4. Create OpenAPI docs site using Redoc or Scalar

## References

- [my-helpers API library](/home/paul/Workspaces/my-helpers/backend/go/libraries/api/) — Go backend code generation example
- [Vektor agent frontend API](/home/paul/Workspaces/Vektor/vektor-agent/library/frontend/src/api/) — TypeScript client generation example
- [openapi-typescript](https://github.com/openapi-ts/openapi-typescript) — Lightweight type generator
- [ADR 006: Identity, Tenancy, Sessions](/docs/decisions/006-identity-tenancy-and-browser-control-sessions.md) — Context for identity endpoints