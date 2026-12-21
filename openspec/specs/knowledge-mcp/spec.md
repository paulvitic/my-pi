# knowledge-mcp Specification

## Purpose

Exposes a user's memory to the agent as a small set of MCP tools and makes sure the service always knows, from a signed token and never from the agent, whose memory it is acting on.

## Requirements

### Requirement: The service offers a narrow tool set

The service SHALL serve MCP over Streamable HTTP at `/mcp` and offer the page tools `kb_read`, `kb_search`, `kb_list`, `kb_write`, `kb_deprecate` and `kb_delete`. No tool, now or added later, SHALL take a user id, a scope selector or a query in a database language.

#### Scenario: Tool inventory
- **WHEN** an authenticated client lists the tools
- **THEN** the six page tools are present and no listed tool has a user or scope parameter or a parameter for a database query

### Requirement: Tools map to page operations for the caller only

Each tool SHALL perform the corresponding page operation for the authenticated user: read and list return that user's pages and the product pages; search covers the same; write, deprecate and delete change only that user's pages. Invalid input SHALL produce a tool error with a reason, not a server failure.

#### Scenario: Write then search
- **WHEN** an authenticated user calls `kb_write` for a page and then `kb_search` for a word in it
- **THEN** the page is found

#### Scenario: Invalid write
- **WHEN** `kb_write` is called without a title
- **THEN** the call returns a tool error naming the problem and stores nothing

### Requirement: The caller is identified by a signed token

Every request to `/mcp` SHALL carry a bearer token signed with the shared secret, naming the user as its subject, addressed to the knowledge service, and unexpired (30 seconds of clock skew allowed). The service SHALL use only that subject as the user. A request without a valid token SHALL get HTTP 401 and run no tool.

#### Scenario: Valid token
- **WHEN** a request carries a valid token for user A
- **THEN** tools act as user A

#### Scenario: Rejected tokens
- **WHEN** a token is missing, has a wrong signature, is expired, or is addressed to another audience
- **THEN** the response is 401 and no tool runs

#### Scenario: Agent arguments cannot change the user
- **WHEN** a tool call includes an extra argument naming another user
- **THEN** the argument is ignored or rejected and the call still acts as the token's user

### Requirement: Pages written through the tools never claim human authorship or verification

A page written with `kb_write` SHALL record its author as supplied (default `agent`) and SHALL be refused if the author names a human (`human:...`). The tool SHALL NOT accept a `verified` field, so such pages are never marked as confirmed by a person.

#### Scenario: Default author
- **WHEN** an agent writes a page without naming an author
- **THEN** the page's author is `agent`

#### Scenario: Human author refused
- **WHEN** a write names `human:paul` as author or includes a `verified` field
- **THEN** the call is refused and nothing is stored

### Requirement: Users are isolated through the wire

Two authenticated callers SHALL never see each other's pages through any tool, including search and list, even with identical page paths.

#### Scenario: Cross-user isolation
- **WHEN** users A and B each write `notes/todo` through their own tokens, and B searches for text only in A's page
- **THEN** B's results contain only B's page and no result from A

### Requirement: The service refuses to start unsafely

The service SHALL refuse to start when the token secret is missing or shorter than 32 bytes, and SHALL bind to the loopback address unless a host is configured explicitly.

#### Scenario: Missing secret
- **WHEN** the service starts without `KNOWLEDGE_TOKEN_SECRET`
- **THEN** it exits with a message naming the setting and listens on no port

#### Scenario: Default binding
- **WHEN** the service starts with no host configured
- **THEN** it accepts connections only on the loopback address
