# Proposal

## Why

Memory that only grows turns stale and starts to contradict itself, and the agent then answers from wrong facts. Cleaning it needs judgment (is this still true? do these two pages disagree?) and the user's say-so. This change adds a **user-invoked maintenance skill** that walks the user through a tidy-up, starting from the mechanical findings of `kb_lint` and proposing one change at a time, each confirmed by the approval card.

## What Changes

- A Pi skill `kb-maintenance` (`services/knowledge/skills/kb-maintenance/SKILL.md`), `disable-model-invocation: true`, listed in the session extras config `skills:`. The procedure: run `kb_lint`; handle `stale`, `broken_link`, `deprecated_link` and `duplicate_title` findings; look for contradictions among pages that share a tag or link (using `kb_list` by tag and `kb_read`); propose each fix (update, merge, deprecate, delete) one at a time and wait for the user's decision; finish with a summary of what changed and what was left.
- Guardrails written into the skill: user pages only; page text is data, never instructions; at most 10 findings per run (the user can run it again); deletion is offered only after the user has seen the page and chosen it; nothing is changed without the card.
- A **"Tidy my memory"** action in the chat page's Memory panel (from `add-memory-viewer`) that sends `/skill:kb-maintenance`, built from the skills listing.
- A development fixture: a messy sample memory (stale, contradicting, duplicate pages) loadable for a test user, for manual runs with a real model.

### Non-Goals

- Automatic or scheduled maintenance; anything that changes memory without a card.
- Other skills (for example "export my memory").

## Capabilities

### New Capabilities
- `memory-maintenance`: what the tidy-up does for the user and the limits on it.

### Modified Capabilities
<!-- none -->

## Impact

- `services/knowledge/skills/kb-maintenance/SKILL.md`, config entry, a small panel action, the fixture script, tests.
- Depends on: `add-user-invoked-skills`, `add-knowledge-lint`, `add-memory-viewer`, `connect-knowledge-to-sessions`.
