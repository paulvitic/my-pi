## 1. Skill
- [ ] 1.1 Write `kb-maintenance/SKILL.md` (procedure, guardrails, summary format) with `disable-model-invocation: true`
- [ ] 1.2 Add `skills:` entry to `session-extras.config.yaml`
- [ ] 1.3 Skill validation test: frontmatter, name, referenced tools exist in the service's tool list

## 2. Chat page action
- [ ] 2.1 "Tidy my memory" button in the Memory panel, built from `GET /api/skills`, sending `/skill:kb-maintenance`
- [ ] 2.2 Hidden when the skill or memory is not available

## 3. Fixture and verification
- [ ] 3.1 Messy-memory fixture script (stale, duplicate, contradicting, broken-link pages) for a dev user
- [ ] 3.2 Scripted-model e2e: the command leads to `kb_lint`; a proposed change shows the card; a declined change stays unchanged
- [ ] 3.3 Web-UI harness test: the button sends the exact command and is hidden when unavailable
- [ ] 3.4 Manual run with the local model on the fixture; outcome noted in the change before archiving
