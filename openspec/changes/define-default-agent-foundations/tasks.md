# Tasks

## 1. Default Agent Definition Module

- [x] 1.1 Create `services/agent-session/src/default-agent-definition.ts` with a typed interface (`DefaultAgentDefinition`) and exported object containing all five sections: persona, appAwareness, capabilityMap, trajectory, developmentPhase. Verify file compiles with `pnpm typecheck`.
- [x] 1.2 Populate the persona section: friendly, plain-language helper for everyday tasks, calibrated for non-technical users. Preserve existing intent ("everyday tasks", "not technical"). Verify composed prompt matches existing test regex for persona.
- [x] 1.3 Populate the appAwareness section: curated description of current user-facing functionality (browser control, multi-user identity, chat interface) in plain language suitable for non-technical users. No internal paths or architecture details. Verify composed prompt passes the no-secrets/no-paths test.
- [x] 1.4 Populate the capabilityMap section: list currently available browser-control tools (status, navigate, read-page, propose-write-field, propose-select, propose-submit) with brief user-facing descriptions. Verify the section does not claim unavailable capabilities.
- [x] 1.5 Populate the trajectory section: aspirational context about future directions (knowledge vault, PM capture, cloud drive/calendar/printer integration, specialized agents). Use "being developed toward" framing, not first-person promises. Verify the wording avoids claiming current availability.
- [x] 1.6 Populate the developmentPhase section: state current stage (beta/UAT) so the agent calibrates confidence and encourages feedback. Verify the section exists and is non-empty in the composed output.

## 2. System Prompt Composition

- [x] 2.1 Refactor `services/agent-session/src/system-prompt.ts` to import the definition and compose the final string via a `composeSystemPrompt()` function. Section order: persona → appAwareness → capabilityMap → trajectory → developmentPhase → safety rules. Export `SYSTEM_PROMPT` as before. Verify `pnpm typecheck` passes and existing imports are unaffected.
- [x] 2.2 Move existing safety rules into a clearly separated constant within the module (not in the definition file). Ensure all five existing safety-intent regex patterns still match the composed output. Run `node --test tests/agent-session-prompt.test.ts` and verify all tests pass.
- [x] 2.3 Add new test assertions to `tests/agent-session-prompt.test.ts`: app-awareness mentions browser control and everyday tasks; capability map lists at least one tool; trajectory uses aspirational framing (not "I will be able to"); development phase mentions beta or UAT; no file paths or IP addresses. Verify all tests pass.

## 3. Archive Freshness Gate

- [x] 3.1 Add an `agent_definition_sync` section to `openspec/config.yaml` under archive guidance, analogous to `documentation.vault_sync`. Describe when to check (`when: archive`) and what to verify (appAwareness and capabilityMap freshness after user-facing changes). Validate YAML parses correctly.

## 4. Integration Verification

- [x] 4.1 Start the agent session service locally, send a message asking "what can you help me with?", and verify the response reflects the new app-awareness content rather than only browser mechanics. Confirm safety behavior is unchanged (e.g., ask about passwords). Document observation in PR description.

## Workflow follow-up

- After implementation, verify the composed prompt token count stays reasonable for target models (< 2000 tokens estimated).
- At archive time, run the agent definition freshness check per task 3.1 and record the outcome.
- Update `docs/architecture.md` via okf-knowledge skill if the default agent concept warrants a mention (judge at archive time).
