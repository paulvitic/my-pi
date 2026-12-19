---
type: Reference
title: "ADR 004: TypeScript as the Project Language"
tags: [my-pi]
status: stable
generated: { by: pi/claude-opus-4-6, at: 2026-12-19T12:03:59Z }
sources:
  - id: decision-typescript
    resource: conversation
    title: Decision that all code is eventually TypeScript
    author: human:paul
    last_modified: 2026-12-13T00:00:00Z
  - id: change
    resource: ../../openspec/changes/archive/2026-12-14-add-agent-session-service/design.md
    title: add-agent-session-service design (D12, TypeScript baseline)
  - id: foundations-design
    resource: ../../openspec/changes/platform-foundations-decisions/design.md
    title: platform-foundations-decisions design (D11 note on connection-manager migration)
---

# ADR 004: TypeScript as the Project Language

## Status

✅ Accepted (2026-12-13). **Implemented** by the `add-agent-session-service` change, which
introduced the first TypeScript code (`services/agent-session/`), the shared compiler
configuration and the `pnpm typecheck` script.

## Context

All code in the repository so far is JavaScript (ES modules): the connection manager, the
shared message types, the browser extension, and the tests. The platform is about to grow
services with richer contracts — an agent session service built on the Pi SDK, a knowledge
service, a web frontend — where typed interfaces between components pay for themselves.
The project owner's direction is that **all code becomes TypeScript eventually**.

## Decision

1. **New code is written in TypeScript**, starting with `services/agent-session/`.
2. **Existing JavaScript is migrated incrementally**, in separate OpenSpec changes, not
   all at once and not as a side effect of unrelated work.
3. **No build step for Node code.** Node runs `.ts` files directly through its built-in type
   stripping (on by default from Node 22.18). Type checking is a separate step
   (`pnpm typecheck`, the TypeScript compiler with no emit).
4. **Strict, erasable-only TypeScript.** Strict compiler settings, and `erasableSyntaxOnly`
   so that anything type stripping cannot run (enums, namespaces, constructor parameter
   properties) fails at check time rather than at runtime. Use string-literal unions and
   `const` objects instead of enums. Relative imports carry the `.ts` extension.
5. **Browser code is compiled**, because browsers do not run TypeScript: the compiler
   alone, ES modules, no bundler.
6. **Minimum Node version is 22.18** for the repository.

## Rationale

- Typed interfaces between services reduce drift, especially for message contracts shared
  between the server and the extension.
- Native type stripping avoids a build in every development loop and avoids another
  runtime dependency. The constraints it imposes (erasable syntax only) are small.
- Incremental migration keeps each change reviewable and the existing test suite running.

## Consequences

### Positive

- Contracts such as the wire protocol can be typed once and shared.
- No transpile step to debug in development; stack traces point at the source.

### Negative / Costs

- The repository is mixed JavaScript and TypeScript for a while. New TypeScript does not
  import the existing JavaScript until that code has been migrated.
- Type stripping does not check types, so `pnpm typecheck` must run separately (CI wiring
  is a follow-up).
- Enums and similar syntax are unavailable.
- The browser extension, when migrated, will need a compile step for Chrome.

## Migration Order (guidance for future changes)

1. `packages/types` — the wire contract, so everything else can depend on typed messages
2. `services/connection-manager` and its MCP surface
3. `packages/browser-extension` — needs a compile step for the extension runtime
4. Tests, alongside the code they cover

### Note on step 2 (added 2026-12-19)

The planned always-on connection-manager redesign ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md),
D11) rewrites most of `services/connection-manager` anyway (HTTP transport, session registry,
per-user routing), so that change migrates the service to TypeScript **as part of its own
work** rather than as a separate migration step — writing new code in JavaScript only to
convert it afterwards would be wasted effort. ADR 004 puts the shared wire types
(`packages/types`, step 1) first because the connection manager imports them; whether the
redesign change migrates them first as a separate step or folds them in is decided there.

## Alternatives Considered

### Keep JavaScript with JSDoc types
**Rejected.** Weaker tooling and not the stated direction.

### Run TypeScript through a runner such as `tsx`
**Rejected for now.** An extra dependency for something Node does natively. It remains an
option if a needed language feature is not supported by type stripping.

### Compile everything to a `dist` directory first
**Rejected for now.** Adds a build to every development loop. It can be added later for
deployment without changing source, since the compiler settings are compatible.

## Related

- [ADR 001: Monorepo Structure](/decisions/001-monorepo-structure.md)
- [Browser Control](/browser-control.md) — the current JavaScript implementation
