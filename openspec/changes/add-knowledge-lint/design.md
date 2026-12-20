# Design

## Context

Memory maintenance has a mechanical part and a judgment part. The mechanical part is cheap, exact and repeatable, so it belongs in the service; the judgment part needs the model and the user and belongs in a skill. Findings give the skill a short worklist instead of the whole memory.

## Decisions

### D1: One tool, one report
A single `kb_lint` returns all kinds so the agent makes one call. Filtering by kind is not needed at this size.

### D2: Cypher queries inside the store module
Each finding kind is one query restricted to `scope = 'user' AND userId = $caller`, so the existing "no Cypher outside the store" rule and the isolation tests extend naturally.

### D3: Severity
`broken_link`, `deprecated_link`, `stale` are warnings; `aging`, `duplicate_title` notices; `isolated` info. Ordered by severity then path so the capped list shows the most useful first.

### D4: Thresholds
Aging threshold (default 365 days) and the cap (default 100) are service settings, not tool arguments, so the model cannot be coaxed into huge reports.

### D5: Read-only needs the config entry
Remote tools are gated unless listed read-only; `kb_lint` is added to `readOnlyTools` in `session-extras.config.yaml` as part of this change, else it would show an approval card for a harmless read.

## Risks

- **Noise from `isolated`** (most flat memories have unlinked pages) → informational, listed last, counted but excluded from the default skill worklist.
- **Aging misreads timeless facts** → it only suggests a look; nothing is changed automatically.
