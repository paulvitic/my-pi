# safety-controls Specification

## Purpose

Defines the channel-level safety rails enforced during the proof of concept: no command may auto-submit a form, execution pauses and hands control back to the user when a challenge is detected, and sensitive values are kept in memory only.

## Requirements

### Requirement: No auto-submit
The system SHALL NOT execute any command that submits a form or otherwise finalizes a transaction; submission remains an explicit human action.

#### Scenario: Submit-like command rejected
- **WHEN** a command that would submit a form or finalize a transaction is dispatched
- **THEN** the system refuses to execute it and records the refusal in the audit log

### Requirement: Pause on challenge detection
The extension SHALL pause command execution and surface control back to the user when it detects a CAPTCHA, one-time-password prompt, or other human-verification challenge, resuming only after the user resolves it.

#### Scenario: Challenge detected mid-sequence
- **WHEN** a command execution encounters a CAPTCHA or OTP challenge on the page
- **THEN** execution halts, the user is notified to resolve the challenge, and no further commands run until the user signals readiness

#### Scenario: Resume after challenge
- **WHEN** the user confirms the challenge has been resolved
- **THEN** command execution may resume from the paused point

### Requirement: Sensitive values stay in memory only
The system SHALL keep sensitive field values (such as personal or financial data) in memory for the duration of the session only, and SHALL NOT persist them to disk or transmit them beyond what the specific command requires.

#### Scenario: Sensitive value not persisted
- **WHEN** a command writes or reads a sensitive field value
- **THEN** the value is held only in memory for the session and is not written to any persistent store

#### Scenario: Session end clears sensitive state
- **WHEN** the session ends or the extension disconnects
- **THEN** any in-memory sensitive values are discarded
