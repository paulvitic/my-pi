# action-audit-log Specification

## Purpose

Provides a structured, append-only record of every command dispatched by the server and executed by the extension, so that all browser actions taken on the user's behalf are traceable after the fact.

## Requirements

### Requirement: Every dispatched command is logged
The control server SHALL append an audit entry for each command it dispatches, recording at minimum the correlation identifier, command name, target (when applicable), timestamp, and dispatch outcome.

#### Scenario: Command dispatched
- **WHEN** the server dispatches a command to the extension
- **THEN** an audit entry is appended capturing the command identity, target, timestamp, and dispatch result

#### Scenario: Dispatch fails
- **WHEN** the server fails to dispatch a command (e.g., no executor available)
- **THEN** an audit entry is still appended recording the failed dispatch and its reason

### Requirement: Execution outcomes are recorded
The audit log SHALL capture the execution outcome returned by the extension for each command, linking it to the original dispatch entry via the correlation identifier.

#### Scenario: Successful execution recorded
- **WHEN** the extension returns a success outcome for a command
- **THEN** the audit entry for that correlation identifier is updated or augmented with the successful outcome

#### Scenario: Failed execution recorded
- **WHEN** the extension returns a failure outcome for a command
- **THEN** the audit entry records the failure reason alongside the command details

### Requirement: Audit entries are never silently dropped
The audit logging mechanism SHALL be append-only within a session and SHALL surface any logging failure rather than discarding an entry unnoticed.

#### Scenario: Logging write error
- **WHEN** an audit entry cannot be written
- **THEN** the failure is surfaced to the operator instead of the entry being silently lost
