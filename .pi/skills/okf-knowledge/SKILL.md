---
name: okf-knowledge
description: Query, ingest into, update, and curate OKF-compliant Obsidian knowledge vaults (any location). Use when asked to look something up in a knowledge base, file/ingest a document or article into it, answer questions from accumulated knowledge, update existing knowledge, or clean up / purge outdated and contradicting info. Follows the Open Knowledge Format (OKF) v0.2 specification. The vault root is resolved per conversation; if the user has not supplied a path, ask for it before touching any files.
---

# OKF Knowledge Vault

An **OKF v0.2 vault** is a directory of markdown concept files with YAML frontmatter, linked into a graph (often an Obsidian vault, sometimes git-tracked). Per the Open Knowledge Format spec (<https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md>), the spec defines structure, not location — this skill works with any vault.

## Resolving the vault root (do this FIRST, every conversation)

1. **If the user has already named a vault** in this conversation (a path, or an unambiguous reference like "the vault at /home/paul/Workspaces/ai/agent/knowledge"), use it. Set it as `<vault>` below.
2. **Otherwise, ask:** "Which OKF vault should I work with? Give me the path to the vault root." Do not guess, do not default, do not read or write any vault files before the user answers.
3. **Verify:** the given path must contain a root `index.md`. If it doesn't, say so and ask whether it's the right path or a different vault layout.
4. **Remember** `<vault>` for the rest of the conversation. If the user later switches vaults, re-verify as above.

Throughout this skill, `<vault>` means the resolved vault root. All paths are relative to it; use absolute paths (`<vault>/<relative>`) in shell commands.

## OKF v0.2 conventions (always follow these)

- **One concept = one file.** The concept ID is the file path relative to the vault root (minus `.md`). Use lowercase, hyphen/underscore filenames.
- **Reserved filenames:** `index.md` (directory listing, §8) and `log.md` (update history, §9) at any level. They are NOT concept documents. Index and log files carry **no frontmatter** — the single exception is the vault-root `index.md`, which MAY carry only `okf_version: "0.2"`.
- **Frontmatter** on every concept page. `type` is the only REQUIRED key; the rest as applicable:

  ```yaml
  ---
  type: <e.g. Article, Person, Project, Tool, Runbook, Metric, Reference, Playbook>
  title: Human-readable title
  description: One-line summary.
  resource: <canonical URI of the underlying asset, if any>
  tags: [tag1, tag2]
  # --- trust / provenance / lifecycle (all optional but strongly encouraged) ---
  generated: { by: <actor>, at: 2026-01-01T00:00:00Z }   # last meaningful content change
  verified: { by: human:<user>, at: 2026-01-01T00:00:00Z } # confirmation event(s); list or bare mapping
  status: stable            # draft | stable | deprecated (absent ⇒ stable)
  stale_after: 2027-01-01T00:00:00Z   # absolute instant after which content is stale
  sources:                  # provenance: what this concept derives from
    - id: short-key         # stable key for per-claim footnote attribution
      resource: <URL, vault-relative path, or scope descriptor>
      title: Human-readable source label
      author: <actor>                    # optional credibility signal
      last_modified: 2026-01-01T00:00:00Z # optional credibility signal
  ---
  ```

- **Actor convention (§7):** `human:<username>` for the user, `<agent>/<model>` for agent-written content (e.g. `pi/claude-sonnet-4-5`), `process:<id>` for automation. Use the actual username of the person you're working with (e.g. `human:paul`). Trust tiers derive from `verified`: none ⇒ unverified; machine actors only ⇒ machine-confirmed; any `human:` ⇒ human-reviewed.
- **v0.1 legacy:** a bare `timestamp` key is superseded by `generated.at`; a body `# Citations` list is superseded by `sources`. When touching a legacy page, migrate it.
- **Tag syntax (Obsidian-compatible):** letters, digits, `-`, `_`, `/` only; never purely numeric; prefer lowercase kebab-case (`llama-cpp`, not `llama.cpp`).
- **Links:** standard markdown links, NEVER `[[wikilinks]]`. Prefer bundle-relative absolute paths starting with `/` (e.g. `[hardware](/tech/hardware.md)`) — stable under file moves; relative paths are acceptable. Links form the knowledge graph — cross-reference generously, in both directions. Broken links are tolerated (not-yet-written knowledge), but avoid creating them.
- **Per-claim attribution:** cite a source inline with a markdown footnote whose label equals a `sources[].id`:

  ```markdown
  Llama.cpp routes models via aliases.[^llamacpp-docs]

  [^llamacpp-docs]: llama.cpp server documentation
  ```

- **`references/` convention:** external material worth preserving verbatim goes under `references/` (immutable source mirrors — read, never modify).
- **Templates:** if the vault has `_templates/okf-concept.md` (or a similar template file), use it for new concepts. If not, follow the frontmatter shape above.

## Operation: Query

1. Read `<vault>/index.md` first to find relevant pages; drill into only those.
2. Fall back to `rg -i "<term>" <vault> --glob '*.md'` for full-text search.
3. Weigh what you read: prefer `status: stable`, human-verified, non-stale pages; flag anything `deprecated` or past `stale_after` when citing it.
4. Synthesize the answer WITH links/citations to the concept pages used.
5. If the answer is a valuable synthesis (comparison, analysis, discovered connection), offer to file it back as a new concept page so it compounds.

## Operation: Ingest (create new knowledge)

When given a source (URL content, file, article, notes) to file into the vault:

1. If it's a raw document worth preserving, mirror it under `references/` (immutable).
2. Read it fully; discuss key takeaways with the user if the framing is ambiguous.
3. Write the concept page(s): a summary page for the source, plus updates to every related entity/topic page it touches. Record provenance in `sources` (with `id`s for footnoted claims) and set `generated: { by: <agent>/<model>, at: <now> }`.
4. Note contradictions with existing claims explicitly rather than silently overwriting (see Curate below).
5. Maintain cross-links in BOTH directions.
6. Update `index.md` files: every page listed with a link and its one-line `description`, grouped under section headings.
7. Append to `log.md` (see log format below).
8. Do NOT commit to git unless asked; mention that changes are uncommitted.

## Operation: Update (existing knowledge)

When new information touches an existing page:

1. Edit the page in place; update `generated.at` (and `generated.by` to the acting agent).
2. Add/extend `sources` for the new material; keep old sources that still back remaining claims.
3. An update invalidates prior confirmation — do NOT carry `verified` forward unless the user confirms the updated content (then record `verified: { by: human:<user>, at: <now> }`).
4. If new info supersedes old claims, rewrite them; if it conflicts and can't be resolved, state both with sources and flag the conflict to the user.
5. Update `index.md` descriptions if they changed; append to `log.md`.

## Operation: Curate / Purge (cleanup of old, outdated, contradicting info)

On request ("clean up", "purge", "resolve contradictions"):

1. Scan the vault (index first, then pages) for:
   - Pages past `stale_after`, or with old `generated.at` on volatile topics
   - Contradicting claims across pages; claims superseded by newer sources
   - `status: deprecated` pages whose inbound links should be repointed
2. **Report findings and a proposed action per item; act only after confirmation.**
3. Prefer graceful degradation over deletion:
   - Outdated but historically useful ⇒ `status: deprecated` + a pointer to the successor page
   - Wrong/superseded claims ⇒ rewrite with current facts and updated `sources`
   - Truly worthless pages ⇒ delete the file, remove it from `index.md`, and repoint or remove inbound links
4. When resolving contradictions, prefer the claim with stronger provenance (human-verified > machine-confirmed > unverified; newer `last_modified`/`generated.at` on comparable sources).
5. Append a log entry recording what was deprecated, rewritten, or deleted and why.

## Operation: Lint

On request ("health-check the wiki", "lint the knowledge base"), check:

- Concept pages missing required `type` frontmatter or with unparseable YAML
- Legacy v0.1 fields (`timestamp`, body `# Citations`) needing migration to `generated`/`sources`
- Frontmatter on `index.md`/`log.md` (only root `index.md` may carry `okf_version`)
- Broken links and `[[wikilinks]]` that slipped in; footnote labels without a matching `sources[].id`
- Orphan pages (no inbound links, not in `index.md`); `index.md` out of sync with actual files
- Pages past `stale_after`; contradictions between pages
- Concepts mentioned repeatedly but lacking their own page

Report findings first; fix only after confirmation. Log the pass afterwards.

## Log format (`log.md`, per spec §9)

Flat list of date-grouped entries, **newest first**, no frontmatter:

```markdown
# Vault Update Log

## 2026-07-25
* **Update**: Refreshed [llama-server](/tech/llama-server.md) with new model aliases.
* **Creation**: Added [obsidian-vault](/tech/obsidian-vault.md).
* **Deprecation**: Marked [old-setup](/tech/old-setup.md) deprecated; superseded by pi-harness.
```

Date headings MUST be ISO `## YYYY-MM-DD`; the leading bold verb (**Creation**, **Update**, **Deprecation**, **Curation**, **Lint**) is the convention here.
