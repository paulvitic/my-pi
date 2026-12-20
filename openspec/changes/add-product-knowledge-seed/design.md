# Design

## Context

`add-knowledge-store` reserves `scope = 'product'` (`userId` null), readable by all, writable only by internal code. The knowledge skill in `.pi/skills/okf-knowledge` defines the page conventions to follow.

## Decisions

### D1: Bundle lives with the service, not in `docs/`
`docs/` is developer knowledge for this repo (OKF vault managed by okf-knowledge; per the project rule it is not a user-facing product). The user-facing product description is separate content, written for an end user, in `services/knowledge/seed/product/`.

### D2: Idempotent sync by content hash
Each page's hash (of its normalised frontmatter and body) is stored on the node. Start-up computes the bundle's hashes, upserts differences, and deletes product pages whose path is not in the bundle. One transaction, so a failure leaves the previous product content. User pages are never matched because the seeder's queries are restricted to `scope = 'product'`.

### D3: Validate first, then apply
A pure validator (frontmatter, path, link resolution within the bundle) runs before touching the database; it also runs as a CI script without Neo4j.

### D4: Users can shadow, not overwrite
A user may write a page at a path that exists in product scope; it lives in their own scope and the product page is untouched. Read, list and search show both, with the scope marked so the agent can tell them apart (the store's page result carries `scope`).

### D5: Minimum initial content
Four to six short pages: product overview, what the agent can do now, how memory works and what is shared, privacy basics, getting help. Content that duplicates a spec is avoided; it links nowhere private.

## Risks

- **Bundle and `appAwareness` disagree** → stays one source after `add-memory-agent-guidance` shrinks `appAwareness`; the agent-definition sync gate at archive time already requires keeping it accurate.
- **A bad bundle blocks start** → validation reports the page; applying nothing is the safe default, with the service still starting without product pages if configured (`SEED_STRICT=false`).
