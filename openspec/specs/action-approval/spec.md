# action-approval Specification

## Purpose

Defines the human-in-the-loop approval protocol: how the control server proposes browser actions for user review, how the extension presents them for an explicit accept or reject decision, and how outcomes are communicated back so that no browser action executes without the user's consent.

## Requirements

### Requirement: Server proposes actions before execution
The control server SHALL support proposing an action to the extension for user approval instead of executing it immediately. A proposal SHALL carry a correlation identifier, the action name, its parameters, and a human-readable description of what the action will do.

#### Scenario: Server dispatches a proposal
- **WHEN** the server proposes an action to a paired extension
- **THEN** the extension receives the proposal with its description and presents it to the user for decision

#### Scenario: Proposal targets the bridged tab
- **WHEN** a proposal is accepted by the user
- **THEN** the proposed action executes against the currently bridged tab

### Requirement: User approves or rejects each proposal
The extension SHALL present each proposal to the user with Accept and Reject options. No proposed action SHALL execute without an explicit user acceptance.

#### Scenario: User accepts a proposal
- **WHEN** the user clicks Accept on a proposal
- **THEN** the extension executes the proposed action and returns the execution result to the server

#### Scenario: User rejects a proposal
- **WHEN** the user clicks Reject on a proposal
- **THEN** the extension does not execute the action and returns a rejection outcome to the server

#### Scenario: Proposal expires without decision
- **WHEN** a proposal remains unanswered beyond a defined timeout
- **THEN** the extension cancels the proposal, returns a timeout outcome, and the action does not execute

### Requirement: Proposals are auditable
Every proposal SHALL be recorded in the audit log with its description, the user's decision (accepted, rejected, or expired), and — when accepted — the execution outcome.

#### Scenario: Accepted proposal is logged
- **WHEN** a user accepts a proposal that then executes
- **THEN** the audit log records the proposal, the acceptance, and the execution result under one correlation identifier

#### Scenario: Rejected proposal is logged
- **WHEN** a user rejects a proposal
- **THEN** the audit log records the proposal and the rejection, with no execution entry