# Spec Delta

## MODIFIED Requirements

### Requirement: Connection manager exposes an MCP tool surface
The connection manager SHALL expose an MCP server that agents can connect to, over Streamable HTTP with a session-scoped bearer token for the agent session service, and over stdio for standalone use, providing tools for browser control against the session's paired extension. The MCP surface SHALL be implemented inside the connection manager service per ADR 003, without introducing a separate proxying service. Agents connecting via MCP SHALL NOT need knowledge of the WebSocket protocol or the extension internals.

#### Scenario: Agent connects over stdio
- **WHEN** an MCP client starts the connection manager's stdio server and issues a tool listing request
- **THEN** the client receives the browser-control tool inventory (status, navigate, read-page, propose-write-field, propose-select, propose-submit)

#### Scenario: Agent connects over HTTP
- **WHEN** an MCP client connects to the HTTP endpoint with a valid session token and issues a tool listing request
- **THEN** it receives the same tool inventory, scoped to that session

#### Scenario: Tool call reaches the paired extension
- **WHEN** an agent invokes a browser-control tool while an extension is connected and paired
- **THEN** the MCP layer translates the call onto the existing control protocol and returns the execution result to the agent
