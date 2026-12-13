# safety-controls Specification

## Purpose

Defines the channel-level safety rails enforced during the proof of concept: no page mutation (entry, selection, click or submit) runs without explicit user approval, execution pauses and hands control back to the user when a challenge is detected, and sensitive values are kept in memory only.

## Requirements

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

### Requirement: No unapproved mutation
The system SHALL NOT execute any page mutation — form submission, text entry into a field, selection change, or activation of a link or button — without an explicit user approval decision delivered through the extension's approval flow. Because a link's effect cannot be reliably classified as navigation versus a server-side action, clicks are mutations for this purpose. Refusals and expiries of unapproved mutations SHALL be recorded in the audit log.

#### Scenario: Submit requires approval
- **WHEN** a submit action is proposed and the user accepts it in the extension popup
- **THEN** the submission executes and the decision and outcome are recorded in the audit log

#### Scenario: Unapproved mutation never executes
- **WHEN** a mutation proposal (entry, selection, click, or submit) is rejected or expires without a decision
- **THEN** no page modification occurs and the rejection or expiry is recorded in the audit log

#### Scenario: Direct dispatch of a mutation refused
- **WHEN** a direct (non-proposal) command attempting a page mutation is dispatched over the channel
- **THEN** the system refuses to execute it and records the refusal in the audit log
