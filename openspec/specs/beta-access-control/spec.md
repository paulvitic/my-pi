# beta-access-control Specification

## Purpose

Defines the beta enrollment controls for user accounts: invite-only registration with bounded-lifetime single-use invite links, owner-only invite minting via CLI, rate limiting on authentication endpoints, and a toggleable identity flag for local development.

## Requirements

### Requirement: Enrollment is invite-only during beta
During the beta phase, new user accounts SHALL be created only by consuming a valid one-time invite link. Self-signup, open registration, and admin-created accounts without an invite are prohibited. Invites SHALL be minted exclusively via a CLI command available to the platform owner; no web UI for invite management exists in this change.

#### Scenario: Uninvited user cannot register
- **WHEN** someone navigates to a registration endpoint without a valid invite token
- **THEN** the request is rejected with a 403 error

#### Scenario: Invite consumed by correct person
- **WHEN** a recipient opens a valid invite link, provides a display name, and registers a passkey
- **THEN** a user account is created and the invite is marked as consumed

### Requirement: Invite links have bounded lifetime and single use
Each invite SHALL encode a cryptographically random token (≥128 bits of entropy). An invite SHALL expire after a configurable duration (default: 7 days). Once consumed, an invite SHALL NOT be reusable. Consumed invites retain their association with the target user for audit purposes.

#### Scenario: Expired invite rejected
- **WHEN** a user attempts to consume an invite older than its expiry
- **THEN** the request is rejected with a 410 Gone status

#### Scenario: Reused invite rejected
- **WHEN** a previously-consumed invite token is presented again
- **THEN** the request is rejected with a 403 error

#### Scenario: Malformed invite rejected
- **WHEN** an invite token fails signature or format validation
- **THEN** the request is rejected with a 400 error and no account is created

### Requirement: Invite minting is owner-only and audited
Only the platform owner (identified by a configuration-level flag or environment variable, not by runtime authentication) SHALL mint invites. Each mint event SHALL be recorded in the audit log with timestamp, inviter identity (owner), and optional note field. Minted invites SHALL be displayed once at creation time and never retrievable afterward.

#### Scenario: Owner mints invite via CLI
- **WHEN** the owner runs the invite-mint CLI command
- **THEN** a single-use URL is printed once and an audit entry is written

#### Scenario: Non-owner cannot mint
- **WHEN** a non-owner user attempts to call the invite-mint API directly
- **THEN** the request is rejected with a 403 error

### Requirement: Auth endpoints are rate-limited
Authentication challenge issuance, passkey verification, and invite consumption endpoints SHALL be rate-limited per IP address. Default limits: 10 challenge requests / minute, 5 failed verifications / minute, 3 invite consumption attempts / minute. Rate-limit responses SHALL return HTTP 429 with a `Retry-After` header. Limits SHALL be configurable without code changes.

#### Scenario: Brute-force protection on auth endpoint
- **WHEN** more than 10 challenge requests arrive from one IP within one minute
- **THEN** subsequent requests receive a 429 response until the window resets

#### Scenario: Invite enumeration blocked
- **WHEN** more than 3 invite consumption attempts fail from one IP within one minute
- **THEN** further attempts are throttled regardless of whether tokens are valid

### Requirement: Beta access state is explicit and toggleable
The system SHALL support a configuration flag (`IDENTITY_ENABLED` or equivalent) that controls whether authentication is enforced. When disabled, existing unauthenticated behavior is preserved for local development and testing. When enabled, all protected endpoints reject unauthenticated requests. The flag SHALL NOT require a database migration to toggle.

#### Scenario: Identity disabled allows local dev flow
- **WHEN** `IDENTITY_ENABLED=false` (or unset)
- **THEN** chat and session endpoints accept unauthenticated requests as before

#### Scenario: Identity enabled enforces auth
- **WHEN** `IDENTITY_ENABLED=true`
- **THEN** protected endpoints reject requests lacking a valid bearer token