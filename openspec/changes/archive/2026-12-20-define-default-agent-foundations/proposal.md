# Proposal

## Why

The default agent currently has a flat ~24-line system prompt focused solely on browser-operation mechanics. It knows how to drive the browser but knows nothing about what the application is, what users can do with it, or where the product is headed. As the platform matures — multi-user identity live, UAT underway, more services arriving — the default agent needs to become the app's support hotline and eventual product-manager interface for non-technical users. This change lays the structural foundations for that evolution without adding new capabilities or changing the isolation architecture.

## What Changes

- Replace the single flat `SYSTEM_PROMPT` string with a **composed system prompt** built from a structured TypeScript definition (`default-agent-definition.ts`) with typed sections.
- Enrich the agent's self-knowledge with:
  - **Persona**: friendly, plain-language helper for everyday tasks (existing intent, better structure).
  - **App awareness**: curated description of what the app does today, what features exist, and how non-technical users interact with them.
  - **Capability map**: which tools are available now (browser-control) and what they can do.
  - **Product trajectory**: what the agent will eventually be able to do (knowledge vault, PM capture, specialized agents) — stated as context, not claimed capability.
  - **Development-phase awareness**: what stage the app is at (UAT/beta), so the agent can calibrate expectations.
- Keep existing safety rules, test guardrails, and the `systemPrompt: string` interface to `agent.ts` unchanged.
- Extend `tests/agent-session-prompt.test.ts` with assertions covering the new app-awareness content.
- Add an OpenSpec customization note so that at archive time, the agent product knowledge section is checked for staleness (similar to how `docs/` vault sync already works).

## Capabilities

### New Capabilities

- `default-agent-definition`: The structured definition of the default agent's identity, app-awareness knowledge, capability map, and product trajectory — how it is composed into the system prompt and what it must contain.

### Modified Capabilities

(none — the `agent-session-runtime` spec's intent requirements remain satisfied; the system prompt still describes a helper for everyday tasks with the same safety rules. No requirement-level behavior changes.)

## Impact

- **Code**: `services/agent-session/src/system-prompt.ts` (refactored), new `services/agent-session/src/default-agent-definition.ts`.
- **Tests**: `tests/agent-session-prompt.test.ts` extended.
- **Docs**: `docs/architecture.md` may need a brief mention of the default agent concept (handled via okf-knowledge skill at archive time).
- **OpenSpec config**: A note in the archive guidance about checking agent definition freshness (analogous to `documentation.vault_sync`).
- **No breaking changes**: The `AgentOptions.systemPrompt` interface is unchanged; `agent.ts` requires no modifications.
- **ADRs**: No new ADR needed — this is an evolution within the existing `agent-session-runtime` design (D9), not a new architectural pattern.
