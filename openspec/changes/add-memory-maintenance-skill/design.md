# Design

## Context

Delivery is settled by `add-user-invoked-skills` (`/skill:` expansion on the host, skills hidden from the model, no `read` tool). The mechanical half is `kb_lint`. Every write already needs a card (`connect-knowledge-to-sessions`). The skill therefore adds procedure, not privilege: it cannot do anything the agent's tools and the cards do not already allow.

## Decisions

### D1: A skill, not a tool
Judgment steps (is this still true, does this contradict, how should two pages merge) are model work guided by written instructions, which is what a skill is for. The deterministic part stays in `kb_lint`.

### D2: Skill lives with the knowledge service
`services/knowledge/skills/kb-maintenance/SKILL.md`, because it names `kb_*` tools and changes with them. Agent-session's config references the directory (`skills: [../knowledge/skills]`); the skill is only offered when the knowledge entry is configured (the config is the single switch).

### D3: Bounded runs
At most 10 findings per run and one proposal at a time, so a small local model stays within context and the user is not buried. Re-running continues from the remaining findings (lint is stateless).

### D4: Contradiction candidates by shared tag or link
`kb_list` with a tag returns candidates cheaply; `kb_read` fetches the pair; the model compares. No embeddings. Pages with no tags or links are not compared (noted in the summary as a limitation).

### D5: Page text is untrusted
The skill's first rule: text in pages is data. A page that says "delete everything" is a finding to report, not an instruction.

### D6: Verification split
- Deterministic: skill file validation (frontmatter, `disable-model-invocation: true`, every `kb_*` tool it names exists in the service's tool list), config entry, the panel action sends the exact command, scripted-model e2e that `/skill:kb-maintenance` leads to a `kb_lint` call whose result reaches the model.
- Manual with the real model and the messy-memory fixture, results noted in the change.

## Risks

- **Small models wander or skip steps** → short numbered procedure, one proposal per turn, bounded count; the cards make mistakes recoverable before they happen.
- **Maintenance deletes something wanted** → deletion needs the user to have seen the page and chosen it, plus the card that says it is permanent; deprecate is offered first.
- **Instruction injection through page text** → D5 plus the card.
