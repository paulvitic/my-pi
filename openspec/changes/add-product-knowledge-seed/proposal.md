# Proposal

## Why

The default agent knows the product only through a flat prompt (`appAwareness` in `default-agent-definition.ts`). A seeded, shared, read-only body of product knowledge lets the agent look details up in the same memory it uses for the user, keeps the prompt short, and gives every user useful memory content from day one. It also exercises the `product` scope the store already reserves.

## What Changes

- A **seed bundle** of OKF pages in the repository (`services/knowledge/seed/product/`): what the app is, what the agent can and cannot do today, how memory works, privacy basics. Authored by us, versioned in git, not user data and not a copy of `docs/` (which is developer knowledge).
- On startup the knowledge service **loads the bundle into the `product` scope idempotently**: new pages added, changed pages updated (by content hash), pages removed from the bundle removed from the store. Seeding never touches user pages.
- Product pages are **readable and searchable by every user and writable by nobody through the tools**; only the seeder changes them.
- A check that bundle pages are valid and their links resolve, runnable in CI without Neo4j.

### Non-Goals

- Telling the agent to use the product knowledge (`add-memory-agent-guidance`).
- Shrinking `appAwareness` (done there, once the lookup path is proven).
- Seeding per-user starter memory; ingesting arbitrary documents.

## Capabilities

### New Capabilities
- `product-knowledge`: the shared, read-only product knowledge, how it is seeded and what users can do with it.

### Modified Capabilities
<!-- none -->

## Impact

- `services/knowledge/seed/product/*.md`, a seeder module run at service start, a bundle validator script, tests.
- Depends on: `add-knowledge-store` (product scope, read-only rule). Independent of the session wiring but only useful after `connect-knowledge-to-sessions`.
