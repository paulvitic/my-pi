# agent-mcp-interface Specification

## Purpose

Defines the stdio MCP tool surface the connection manager exposes to agents: which tools exist, which are read-only and which are approval-gated mutations, and how tool calls translate onto the existing control protocol without changing it.

## Requirements

### Requirement: Connection manager exposes an MCP tool surface
The connection manager SHALL expose an MCP server over stdio that agents can connect to, providing tools for browser control against the paired extension. The MCP surface SHALL be implemented inside the connection manager service per ADR 003, without introducing a separate proxying service. Agents connecting via MCP SHALL NOT need knowledge of the WebSocket protocol or the extension internals.

#### Scenario: Agent connects over stdio
- **WHEN** an MCP client starts the connection manager's stdio server and issues a tool listing request
- **THEN** the client receives the browser-control tool inventory (status, navigate, read-page, propose-write-field, propose-select, propose-submit)

#### Scenario: Tool call reaches the paired extension
- **WHEN** an agent invokes a browser-control tool while an extension is connected and paired
- **THEN** the MCP layer translates the call onto the existing control protocol and returns the execution result to the agent

### Requirement: Tools are classified read-only or mutation-gated
Every MCP tool SHALL be classified as either read-only or mutation. Read-only tools (status, navigate, read-page) execute directly. Mutation tools (propose-write-field, propose-select, propose-submit) SHALL NOT modify the page without an explicit user approval decision delivered through the extension's approval flow. No MCP tool SHALL bypass the approval requirement for mutations.

#### Scenario: Read-only tool executes without approval
- **WHEN** an agent invokes read-page while the extension is paired and a tab is bridged
- **THEN** the page content is returned to the agent without any user approval step

#### Scenario: Mutation tool requires approval
- **WHEN** an agent invokes propose-write-field
- **THEN** no page modification occurs until the user accepts the proposal in the extension popup; on rejection or timeout, nothing is written and the agent receives the decision outcome

### Requirement: MCP layer does not alter the control protocol
The MCP surface SHALL translate agent tool calls onto the existing WebSocket command/proposal/result messages defined in the shared types package. The wire protocol between connection manager and extension SHALL NOT change as a consequence of adding the MCP surface, and existing non-MCP consumers (CLI, tests) SHALL continue to function unchanged.

#### Scenario: Existing consumers unaffected
- **WHEN** the MCP server module is present and the CLI drives the server as before
- **THEN** CLI commands, pairing, dispatch, and the existing test suite behave identically to their pre-MCP behavior

#### Scenario: Protocol translation only
- **WHEN** an agent tool call is processed
- **THEN** the resulting message on the WebSocket channel uses the established command, proposal, or result shapes with correlation identifiers, with no new transport semantics
