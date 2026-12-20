# Proposal

## Why

Keeping memory clean has a deterministic half (what can be checked mechanically) and a judgment half (is this still true, do these two pages contradict). The agent should not spend model tokens finding broken links or listing expired pages. This change adds one read-only tool that reports the mechanical findings for the caller's own pages; the judgment half is a skill (`add-memory-maintenance-skill`) that starts from these findings.

## What Changes

- New MCP tool **`kb_lint`** on the knowledge service, read-only, scoped to the caller's own pages (product pages are not linted):
  - `broken_link`: a link whose target page does not exist;
  - `stale`: `stale_after` has passed;
  - `aging`: no change for a long time (default 365 days) and no `stale_after` set;
  - `deprecated_link`: an active page links to a deprecated page;
  - `duplicate_title`: two pages share a title (case-insensitive);
  - `isolated`: a page with no links in or out (informational).
- Findings are structured (kind, path, detail, severity), capped (default 100, with a `truncated` flag), and counted per kind.
- `kb_lint` is added to the knowledge entry's read-only tools so it needs no approval card.

### Non-Goals

- Contradiction detection, merging, any change to memory (skill, next change).
- Linting the product scope.

## Capabilities

### New Capabilities
- `knowledge-lint`: the mechanical health report for a user's memory.

### Modified Capabilities
<!-- none -->

## Impact

- `services/knowledge/` (one query module and the tool); `session-extras.config.yaml` read-only list; tests against Neo4j with fixture memories.
- Depends on: `add-knowledge-mcp-endpoint`, `connect-knowledge-to-sessions` (for the read-only entry; the tool itself works without it).
