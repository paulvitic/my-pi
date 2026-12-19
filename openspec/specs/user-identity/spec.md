# user-identity Specification

## Purpose

Defines the user identity system: persistent user accounts with UUIDs, passkey-based authentication via WebAuthn challenge-response, opaque session tokens for API requests, and a standalone identity package that exposes user context to consuming services without coupling to specific service implementations.

## Requirements

### Requirement: User accounts exist with unique identifiers
The system SHALL maintain a persistent store of user accounts, each identified by a stable UUID assigned at creation. A user account SHALL have exactly one display name (string, 1–64 characters) and zero or more registered passkeys. No email address, password, or phone number is required or stored.

#### Scenario: Account created via invite acceptance
- **WHEN** a valid one-time invite link is consumed and a passkey is registered successfully
- **THEN** a new user account exists with a UUID and the provided display name

#### Scenario: Display name validation
- **WHEN** an invite is consumed with an empty or >64-character display name
- **THEN** the request is rejected with a 400 error and no account is created

### Requirement: Passkey registration binds a credential to a user
A registered passkey SHALL be bound to exactly one user account. Registration SHALL use the WebAuthn platform API over a secure context (HTTPS or localhost). The system SHALL store only the public key credential ID, public key, and sign count; private keys never leave the authenticator.

#### Scenario: First passkey registered on invited device
- **WHEN** a user completes passkey registration after consuming an invite
- **THEN** the credential is stored against that user's account and can be used for authentication

#### Scenario: Same passkey cannot register twice
- **WHEN** a user attempts to register a passkey whose credential ID already exists in the system
- **THEN** the request is rejected and no duplicate credential is stored

### Requirement: Authentication via passkey challenge-response
Authentication SHALL proceed as follows: (1) client requests an authentication challenge; (2) server generates and stores a random challenge tied to the session; (3) client signs the challenge with the passkey; (4) server verifies the signature against the stored public key. On success, the server issues a session token. Challenges SHALL expire after 5 minutes and SHALL be single-use.

#### Scenario: Successful login
- **WHEN** a user presents a valid signature for a pending challenge
- **THEN** a session token is issued and returned

#### Scenario: Expired challenge rejected
- **WHEN** a user submits a response after the challenge has expired (>5 minutes old)
- **THEN** the request is rejected with a 401 error

#### Scenario: Replayed challenge rejected
- **WHEN** a previously-used challenge is submitted again
- **THEN** the request is rejected with a 401 error

### Requirement: Session tokens identify authenticated requests
Upon successful authentication, the server SHALL issue an opaque session token. Subsequent API requests SHALL include this token in the `Authorization: Bearer <token>` header. Tokens SHALL be validated against the persistent session store; revoked or expired tokens are rejected. Default token lifetime: 30 days of inactivity (sliding expiration).

#### Scenario: Authenticated request accepted
- **WHEN** a request includes a valid, non-expired bearer token
- **THEN** the request is processed as that user

#### Scenario: Missing token rejected
- **WHEN** a protected endpoint receives a request without an Authorization header
- **THEN** the request is rejected with a 401 error

#### Scenario: Revoked token rejected
- **WHEN** a request includes a token that has been explicitly revoked
- **THEN** the request is rejected with a 401 error regardless of age

### Requirement: User context is available to consuming services
The identity package SHALL expose a verification function that accepts a bearer token and returns `{ userId: string, displayName: string }` or throws. Consuming services (agent-session, future knowledge service) SHALL use this function to establish user context. The verification function SHALL NOT depend on any service-specific code.

#### Scenario: Agent session resolves user from token
- **WHEN** the agent-session service receives a request with a valid bearer token
- **THEN** it calls the identity verification function and binds the conversation to the returned userId

#### Scenario: Invalid token does not leak internals
- **WHEN** the identity verification function receives a malformed or unknown token
- **THEN** it throws a generic authentication error with no internal details

### Requirement: Identity module has no coupling to agent-session or browser-control
The `packages/identity/` module SHALL NOT import from `services/agent-session/`, `services/connection-manager/`, or any Pi SDK module. It SHALL be usable as a standalone package mounted by any HTTP server. All persistence goes through an injected database adapter interface.

#### Scenario: Package builds independently
- **WHEN** `pnpm build` runs in `packages/identity/`
- **THEN** it compiles without resolving imports outside its own dependency tree

#### Scenario: No reverse dependency
- **WHEN** static analysis checks import directions
- **THEN** no file under `packages/identity/` imports from `services/` or `apps/`