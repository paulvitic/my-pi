## 1. Spike
- [ ] 1.1 Test with a fixture skill: `/skill:sample` expands on the real SDK, `read` is absent, the system prompt does not list the skill, host skills are not loaded

## 2. Wiring
- [ ] 2.1 Parse `skills:` in the session extras config (relative paths, validation, operator warnings)
- [ ] 2.2 Pass the directories as `additionalSkillPaths` with `noSkills: true`; surface diagnostics
- [ ] 2.3 `GET /api/skills` (owner-authenticated like the other endpoints)

## 3. Verification
- [ ] 3.1 Scenario tests: known skill, unknown skill, not announced, tool list unchanged, host skills isolated, bad directory
- [ ] 3.2 Listing endpoint tests, with and without identity

## 4. Docs
- [ ] 4.1 `docs/agent-session-service.md`: how to add a skill and how users run it; `docs/architecture.md` 2c
