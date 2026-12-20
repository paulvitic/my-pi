# Design

## Context

Findings from reading the SDK (`@earendil-works/pi-coding-agent`):
- Skill name, description and path are added to the system prompt only when `read` or `bash` is among the selected tools; the model then loads the body with `read`. Our allowlist deliberately excludes both, so model-driven loading cannot work and should not.
- `AgentSession.prompt()` expands text starting with `/skill:<name>` itself (`_expandSkillCommand`): it reads the skill file on the host and replaces the message with a `<skill name=... location=...>` block plus the arguments. Unknown names pass through.
- `DefaultResourceLoader` with `noSkills: true` still loads `additionalSkillPaths`.

## Decisions

### D1: Host-side expansion only
Use `/skill:` expansion, which needs no tool. Mark skills `disable-model-invocation: true` so they are hidden from automatic selection. This keeps the agent's capabilities unchanged and removes the need for a `read` path guard.

### D2: Skill directories come from session extras config
A `skills:` list in `session-extras.config.yaml` (relative to the file), passed as `additionalSkillPaths` when the conversation's session is built. The knowledge skills will ship next to the knowledge service and be listed here; the session-building code does not change when a capability adds skills.

### D3: `noSkills: true` stays
Host and cwd discovery remain off; only listed directories load. A test with a host skill installed proves isolation.

### D4: Listing endpoint
`GET /api/skills` returns `[{ name, description }]` read from the resource loader, with the same bearer-token rule as other endpoints. It drives chat-page actions later and has no side effects.

### D5: Spike first
Task 1 is a spike test against the real SDK: a fixture skill, `session.prompt("/skill:sample hi")`, assert the model request contains the skill block, with `read` absent from the tools.

## Risks

- **SDK behaviour changes** (expansion semantics, the prompt-hint rule) → the spike test is kept as a regression test.
- **Prompt injection through a skill file** → skills are repo files reviewed like code; nothing user-supplied is ever a skill.
- **A user could invoke a skill meant for another context** → every skill in the configured directories is for any signed-in user; the config lists only skills safe for that.
