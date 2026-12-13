# Spec Delta

## ADDED Requirements

### Requirement: Channel supports proposal message types
The control channel SHALL support additional message types for the approval flow: `propose` (server to extension, carrying an action awaiting user decision), `approval-response` (extension to server, carrying the user's accept or reject decision), and `execute` (server to extension, carrying an approved action to run). These messages SHALL use the same correlation identifier convention as existing command and result messages.

#### Scenario: Proposal flows over the channel
- **WHEN** the server sends a `propose` message
- **THEN** the paired extension receives it and holds the action pending user decision without executing it

#### Scenario: Decision flows back over the channel
- **WHEN** the user decides on a proposal
- **THEN** the extension sends an `approval-response` message carrying the same correlation identifier and the decision

#### Scenario: Approved action executes over the channel
- **WHEN** the server receives an acceptance for a proposal
- **THEN** it may send an `execute` message with the same correlation identifier, and the extension runs the action against the bridged tab

### Requirement: Existing command contract is preserved
The addition of proposal message types SHALL NOT change the behavior of existing `command` and `result` messages. Direct commands SHALL continue to work as before during the transition period.

#### Scenario: Direct command unaffected by proposals
- **WHEN** the server dispatches a direct `command` while no proposals are pending
- **THEN** the extension executes it exactly as it did before the approval flow was introduced