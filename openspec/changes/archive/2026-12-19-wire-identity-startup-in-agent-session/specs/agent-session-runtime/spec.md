# Spec Delta: agent-session-runtime

## MODIFIED Requirements

### Requirement: Sessions carry user attribution for audit

Every audit-log entry written by the connection-manager dispatch path while a conversation is active SHALL include the userId of the authenticated user owning that conversation. When identity is disabled, entries record the implicit local user identifier. This extends the existing `action-audit-log` capability without changing its append-only semantics.

When identity is enabled, the same guarantee SHALL hold on the agent-session HTTP service's production startup path: every run started through the HTTP API is owned by the authenticated user's id, and audit entries written by the service attribute actions to that owner — in production wiring, not only in the test harness.

#### Scenario: Attributed action logged
- **WHEN** an authenticated user triggers a browser action through their conversation
- **THEN** the audit entry records their userId alongside the correlation identifier

#### Scenario: Attribution absent when identity disabled
- **WHEN** identity is disabled and a browser action executes
- **THEN** the audit entry records the implicit local user identifier as before

#### Scenario: Run attributed to authenticated user (production)
- **WHEN** an authenticated request starts a run via the HTTP API while identity is enabled
- **THEN** the run is owned by the authenticated user's id and subsequent audit entries record it