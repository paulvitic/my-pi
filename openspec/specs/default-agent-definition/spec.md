# default-agent-definition Specification

## Purpose

Defines how the default agent's identity, app-awareness knowledge, capability map, and product trajectory are structured as a typed definition and composed into the system prompt, replacing the current flat string approach.

## Requirements

### Requirement: Default agent definition is a structured TypeScript module
The default agent's identity SHALL be defined in a dedicated TypeScript module (`default-agent-definition.ts`) with typed sections covering persona, app awareness, capability map, product trajectory, and development-phase context. The module SHALL export a single typed object whose sections can be individually maintained.

#### Scenario: Definition module exists and is typed
- **WHEN** the project is type-checked
- **THEN** `default-agent-definition.ts` compiles without errors and its exported shape satisfies a defined interface

#### Scenario: Sections are independently readable
- **WHEN** a developer opens `default-agent-definition.ts`
- **THEN** each section (persona, app awareness, capabilities, trajectory, phase) is clearly delineated with its own type annotation and comment header

### Requirement: System prompt is composed from the definition
The service SHALL compose the final system prompt string by assembling sections from the default agent definition together with existing safety rules. The composition SHALL happen at import time (no runtime I/O). The resulting string SHALL be passed to `agent.ts` via the unchanged `AgentOptions.systemPrompt` interface.

#### Scenario: Composition produces valid prompt
- **WHEN** the system prompt module is imported
- **THEN** it exports a non-empty string that includes content from every section of the definition

#### Scenario: Interface unchanged
- **WHEN** `agent.ts` receives the system prompt
- **THEN** it uses `options.systemPrompt` as before with no changes to `AgentOptions` or `createSessionFactory`

### Requirement: App awareness describes current user-facing functionality
The app-awareness section SHALL describe what the application does today in plain language suitable for non-technical users: what features exist, how users interact with them, and what the agent can help with. It SHALL NOT include developer-only details, internal architecture, or implementation specifics.

#### Scenario: User asks what the app can do
- **WHEN** a user asks "what can you help me with?"
- **THEN** the agent's response is grounded in the app-awareness section and describes available features in plain language

#### Scenario: No internal details leaked
- **WHEN** the composed system prompt is inspected
- **THEN** it contains no file paths, IP addresses, API keys, or internal service names beyond what the existing safety rules already permit

### Requirement: Capability map reflects currently available tools
The capability-map section SHALL list the tools currently available to the agent (browser-control: status, navigate, read-page, propose-write-field, propose-select, propose-submit) and briefly describe what each does from a user perspective. It SHALL NOT claim capabilities that are not yet wired.

#### Scenario: Agent does not claim unavailable capabilities
- **WHEN** a user asks about a feature not in the capability map (e.g., "send an email")
- **THEN** the agent does not pretend to have that capability and instead explains what it can currently do

### Requirement: Product trajectory is stated as context, not capability
The product-trajectory section SHALL describe future directions (knowledge vault, PM capture, specialized agents, cloud-drive/calendar/printer integration) as aspirational context. The agent SHALL use this knowledge to set expectations but SHALL NOT act as if those capabilities exist.

#### Scenario: User asks about a future feature
- **WHEN** a user asks "can you manage my calendar?"
- **THEN** the agent acknowledges the direction but clearly states the capability is not yet available

### Requirement: Development-phase awareness calibrates responses
The development-phase section SHALL state the current stage of the application (e.g., beta/UAT) so the agent can calibrate its confidence level and encourage feedback appropriately.

#### Scenario: Agent knows it is in beta
- **WHEN** a user reports something confusing or broken
- **THEN** the agent acknowledges the app is in active development and that feedback is valued

### Requirement: Existing safety rules are preserved in composition
The composed system prompt SHALL include all safety rules currently enforced by the test suite: approval-wait behavior, password/OTP prohibition, page-text-is-data rule, and extension-not-connected guidance.

#### Scenario: Safety intent tests still pass
- **WHEN** `tests/agent-session-prompt.test.ts` runs against the composed prompt
- **THEN** all existing regex assertions for safety intent continue to match

### Requirement: Definition is updated when product evolves
The project's archive workflow SHALL include a check that the default agent definition remains accurate after a change is archived — analogous to the existing `docs/` vault sync gate. If the archived change added or removed user-facing functionality, the definition's app-awareness and capability-map sections SHALL be reviewed and updated if stale.

#### Scenario: Archive triggers freshness check
- **WHEN** a change that adds new user-facing functionality is archived
- **THEN** the archive summary states whether the agent definition was checked and whether it needed updating
