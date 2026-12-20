# Spec Delta

## Purpose

Defines browser-control sessions: per-user objects that bind one browser extension to one user's agent, with a one-time pairing code, per-session routing and isolation, resume after a dropped connection, and a lifetime separate from any conversation.

## ADDED Requirements

### Requirement: A browser-control session belongs to one user

The connection manager SHALL keep an explicit session for each user that needs browser control. A session SHALL belong to exactly one authenticated user, SHALL be created on that user's request, and SHALL hold its own pairing state, extension connection, pending commands and proposals, and audit entries. Several users' sessions SHALL exist at the same time.

#### Scenario: Two users, two sessions
- **WHEN** two users each request browser control
- **THEN** each gets their own session with its own pairing code and neither can reach the other's extension

#### Scenario: Same user, same session
- **WHEN** a user who already has a session requests browser control again
- **THEN** the existing session is returned

### Requirement: Pairing uses a one-time, short-lived code bound to a session

Each session SHALL have a random pairing code that is valid once, expires after a short time, and maps to exactly one session. Pairing an extension with the code SHALL bind that extension's connection to the session and burn the code. A paired session SHALL NOT accept another pairing without a new code.

#### Scenario: Pairing binds the connection
- **WHEN** an extension presents a valid unexpired code
- **THEN** its connection is bound to that session and the code can no longer be used

#### Scenario: Code from another session
- **WHEN** an extension presents a code that belongs to a different session than the one it is meant for, or an expired or used code
- **THEN** pairing is refused and no session is changed

#### Scenario: Second extension on a paired session
- **WHEN** a second extension tries to pair with a session that is already paired
- **THEN** it is refused

### Requirement: Commands and results are routed by session

A command or proposal made through a session SHALL be delivered only to the extension bound to that session, and results SHALL be matched only to that session's pending items. Pending limits, timeouts and the audit log SHALL be per session, and audit entries SHALL carry the session and the user.

#### Scenario: Commands stay in their session
- **WHEN** two sessions each have a paired extension and an agent issues a command through one of them
- **THEN** only that session's extension receives it

#### Scenario: A result cannot settle another session's command
- **WHEN** an extension returns a result carrying an identifier that belongs to another session
- **THEN** it is ignored

### Requirement: Agents reach their session over HTTP with a session-scoped token

The connection manager SHALL serve the browser-control MCP tools over Streamable HTTP. The bearer token SHALL identify one session and SHALL NOT grant access to any other. The tool inventory and behaviour SHALL be the same as over stdio.

#### Scenario: Token scopes the tools to its session
- **WHEN** an agent calls a tool with a session's token
- **THEN** the call acts only on that session

#### Scenario: Wrong or missing token
- **WHEN** a request to the MCP endpoint has no valid session token
- **THEN** it is refused and no session is affected

### Requirement: The pairing code reaches the user, not the model

The pairing code SHALL be given only to the session's owner through the web application. It SHALL NOT appear in the model's context, the conversation history, event streams other than the owner's, or the service console. The agent SHALL learn only whether the session is pending, paired or disconnected.

#### Scenario: Owner sees the code
- **WHEN** a signed-in user opens the pairing panel
- **THEN** they see their session's code and state

#### Scenario: Agent cannot read the code
- **WHEN** the agent asks for the browser status
- **THEN** it receives only the state, never the code

### Requirement: A dropped connection can resume

An extension that loses its connection SHALL be able to resume its session with a resume token issued at pairing, without a new code, while the session is alive. Pending proposals SHALL survive a short grace period and then fail with a clear "extension disconnected" outcome.

#### Scenario: Brief drop
- **WHEN** the extension reconnects within the grace period with its resume token
- **THEN** it is rebound to its session and no re-pairing is needed

#### Scenario: Long drop
- **WHEN** the grace period passes without a reconnect
- **THEN** pending proposals fail as disconnected and the session shows as disconnected until the extension resumes or the user pairs again

### Requirement: A session outlives conversations and ends on explicit close or idle

A session SHALL persist across the user's conversations ("New chat" keeps it and its pairing). It SHALL end on explicit close, after a long idle time, on the user's sign-out, or when the connection manager restarts.

#### Scenario: New chat keeps the pairing
- **WHEN** a user starts a new conversation
- **THEN** their browser session and pairing are unchanged

#### Scenario: Close ends the session
- **WHEN** the user closes their browser session
- **THEN** the extension is unbound, pending items fail, and a new pairing needs a new code
