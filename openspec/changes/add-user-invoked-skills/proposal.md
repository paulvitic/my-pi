# Proposal

## Why

Procedures such as "tidy my memory" are best written as Pi skills (a `SKILL.md` the SDK understands) rather than prompt text or bespoke tools. Today `agent.ts` runs with `noSkills: true` and an explicit tool allowlist without `read`, so no skill can load. The SDK offers a safe middle path: when a user message starts with `/skill:<name>`, Pi itself reads the skill file on the host and inlines it into that message, so the model never needs file access. This change enables exactly that, and nothing broader.

## What Changes

- Session extras config gets an optional `skills:` list of directories (relative to the config file). Their skills are added to each conversation through the SDK's `additionalSkillPaths`. Pi's discovery of the host's own skills stays off (`noSkills: true`).
- Skills are **user-invoked only**: they carry `disable-model-invocation: true`, are not announced to the model, and cannot be loaded by the model on its own. The `read` tool stays off the allowlist.
- A user message beginning with `/skill:<name>` expands to that skill's instructions plus the rest of the message as the request. An unknown name is sent as plain text.
- A listing of the available skills (name and description) so the chat page can offer them is exposed by the service (`GET /api/skills`, owner-authenticated like the rest of the API).
- A sample skill used only by tests proves the path end to end.

### Non-Goals

- Real skills (`add-memory-maintenance-skill`), chat-page buttons (same change), model-invoked skills, file tools for the agent.

## Capabilities

### New Capabilities
- `user-invoked-skills`: how skills are made available, how a user triggers one, and the guarantees about what the agent can read.

### Modified Capabilities
- `session-extras`: configuration can list skill directories (ADDED requirement).

## Impact

- `services/agent-session/src/agent.ts` (resource loader options), `session-extras` config loader, `server.ts` (`GET /api/skills`), tests with a fixture skill.
- Docs at apply time: `docs/agent-session-service.md` (configuring skills, how users run them), `docs/architecture.md` 2c.
