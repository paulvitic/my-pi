# chat-http-api Specification (Delta)

## MODIFIED Requirements

### Requirement: Local-only HTTP service
The service SHALL listen only on the loopback interface. Its port SHALL be configurable, and a port value that lets the operating system choose a free port SHALL be supported so tests do not collide. When identity is enabled (`IDENTITY_ENABLED=true`), the service SHALL additionally accept connections from non-loopback interfaces as configured by deployment settings (ADR 005); the loopback default remains unchanged when identity is disabled.

#### Scenario: Loopback binding
- **WHEN** the service is running with identity disabled
- **THEN** it accepts connections from the local machine only

#### Scenario: Operating-system-assigned port
- **WHEN** the port is configured to let the system choose
- **THEN** the service starts on a free port and reports the actual address

#### Scenario: LAN access when identity enabled
- **WHEN** the service is running with identity enabled and configured for LAN binding
- **THEN** remote clients can reach the service, but unauthenticated requests are rejected per the auth requirement below

### Requirement: Requests from other web pages are rejected
The service SHALL reject requests whose Host header is not a loopback name with the service's port, and SHALL reject state-changing requests whose Origin header is present and is not the service's own origin. State-changing requests SHALL require a JSON content type. The service SHALL NOT send permissive cross-origin headers. When identity is enabled, this protection remains in force; authentication does not substitute for origin validation.

#### Scenario: Cross-origin page tries to send a message
- **WHEN** a script on another website sends a message to the service
- **THEN** the request is rejected and no run starts

#### Scenario: Host header does not match
- **WHEN** a request arrives with a Host header naming a non-loopback host (and identity is disabled)
- **THEN** it is rejected

#### Scenario: Own page works
- **WHEN** the chat page served by the service sends a message
- **THEN** it is accepted

## ADDED Requirements

### Requirement: Protected endpoints require a valid bearer token when identity is enabled
When `IDENTITY_ENABLED=true`, every endpoint except `/api/auth/*` (login, challenge, invite consumption) and static assets SHALL require an `Authorization: Bearer <token>` header carrying a valid session token issued by the identity module. Requests without or with invalid tokens receive 401. When identity is disabled, existing unauthenticated behavior is preserved exactly.

#### Scenario: Unauthenticated message blocked
- **WHEN** identity is enabled and POST /api/messages arrives without an Authorization header
- **THEN** the request is rejected with a 401 error

#### Scenario: Auth flow accessible without token
- **WHEN** identity is enabled and a request arrives at /api/auth/challenge
- **THEN** the request is processed without requiring a prior bearer token

#### Scenario: Identity disabled preserves current behavior
- **WHEN** identity is disabled
- **THEN** all endpoints behave as before this change (no auth required)