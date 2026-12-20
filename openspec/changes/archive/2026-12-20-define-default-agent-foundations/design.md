# Design

## Context

See proposal.md — Why. The current state: `services/agent-session/src/system-prompt.ts` exports a single flat `SYSTEM_PROMPT` string (~24 lines) covering browser-operation mechanics and safety rules. `agent.ts` passes it via `AgentOptions.systemPrompt` into the Pi SDK session factory. Tests in `tests/agent-session-prompt.test.ts` guard intent via regex assertions. The isolation architecture (`noExtensions`, `noSkills`, `noContextFiles`, tool allowlist) is spec-enforced by `agent-session-runtime` and must not change.

Constraints from project config:
- Architecture decisions live in `docs/decisions/` as ADRs. No new ADR needed here (evolution within existing D9 design).
- `docs/` is managed by the okf-knowledge skill; llm-wiki tools must not touch it.
- The archive workflow already has a `documentation.vault_sync` gate for `docs/`; this change extends that pattern to the agent definition.

## Goals / Non-Goals

**Goals:**
- Replace the flat string with a composed, structured definition that is easy to read, maintain, and extend.
- Enrich the agent's self-knowledge with curated app awareness, capability map, trajectory, and phase context.
- Keep the `systemPrompt: string` interface to `agent.ts` completely unchanged.
- Extend test guardrails to cover new content areas.
- Establish an archive-time freshness check pattern for the agent definition.

**Non-Goals:**
- Adding new MCP tools or wiring new capabilities (knowledge vault, GitHub MCP, cloud drive, calendar, printer).
- Changing the isolation architecture (no context files, no extensions, no skills loaded).
- Per-user knowledge customization (future work when OKF vault exists).
- PM-capture or request-filing behavior (future work).
- Any UI changes to the chat interface.

## Decisions

### D1: Typed TypeScript object over Markdown or runtime loading

**Choice**: Define the agent identity as a typed TypeScript object with named sections (`persona`, `appAwareness`, `capabilityMap`, `trajectory`, `developmentPhase`). Compose into the prompt string at import time.

**Alternatives considered:**
- *Markdown file loaded at startup*: More familiar editing experience but introduces runtime I/O, makes typing impossible, and complicates testing. Would need a parser or template engine.
- *Multiple separate TS files per section*: Over-engineered for five sections in one module; adds import complexity without real benefit at this scale.
- *Runtime composition via MCP/knowledge vault*: The infrastructure doesn't exist yet. Revisit when the OKF knowledge vault is built.

**Rationale**: TypeScript gives type safety, IDE support, and compile-time validation. Import-time composition means zero runtime cost and trivial testability (the composed string is just an export). Five sections fit comfortably in one file (~200 lines estimated).

### D2: Composition function with section ordering

**Choice**: A `composeSystemPrompt(definition)` function that joins sections in a deliberate order: persona first (identity), then app awareness (what I know), then capabilities (what I can do), then trajectory (where we're going), then phase (how to calibrate), then safety rules (non-negotiable boundaries last).

**Rationale**: Safety rules go last because they are the strongest constraints and benefit from recency in the prompt. Persona-first establishes identity before knowledge. This ordering is documented in code comments so future editors understand why.

### D3: Safety rules remain inline, not in the definition

**Choice**: The existing safety rules stay as a separate constant within `system-prompt.ts` (or imported from a shared location) rather than being moved into `default-agent-definition.ts`. The definition focuses on *knowledge*; safety is *behavioral policy*.

**Rationale**: Separation of concerns. Safety rules change rarely and are guarded by tests. Mixing them with evolving product knowledge makes both harder to maintain. The composition function merges them.

### D4: Trajectory uses "aspirational context" framing

**Choice**: The trajectory section describes future capabilities using language like "This app is being developed toward..." or "Planned future abilities include..." rather than "I will be able to...". The agent reads this as background knowledge, not as a promise.

**Rationale**: Prevents the model from claiming capabilities it doesn't have while still letting it set user expectations honestly. The spec requires that the agent not act as if future capabilities exist.

### D5: Archive-time check mirrors vault_sync pattern

**Choice**: Add an `agent_definition_sync` entry to the OpenSpec config's archive guidance (analogous to `documentation.vault_sync`). At archive time, if the change affected user-facing functionality, the archiver checks whether `default-agent-definition.ts` needs updating.

**Rationale**: Follows the established project pattern for keeping durable docs fresh. Low overhead (a judgment call, not automated). Keeps the definition alive without requiring constant manual review.

## Risks / Trade-offs

- **[Risk] Definition goes stale between archives** → Mitigation: The archive gate catches major drift. For minor updates, developers can edit the file directly; no process barrier exists.
- **[Risk] Prompt grows too long for small-context models** → Mitigation: Keep each section concise (target < 200 words per section). Monitor token count during UAT. If needed, sections can be trimmed or made conditional on available context window.
- **[Risk] Agent over-relies on static knowledge and ignores live tool results** → Mitigation: The prompt explicitly states that the capability map reflects *configured* tools and that actual availability depends on runtime state (extension connected, etc.). Existing behavior already handles this via the TOOLS_UNAVAILABLE_WARNING path.
- **[Trade-off] Single file vs. split files** → Five sections in one ~200-line file is manageable. If it grows beyond ~400 lines or sections become independently versioned, splitting can happen later without changing the composition interface.
