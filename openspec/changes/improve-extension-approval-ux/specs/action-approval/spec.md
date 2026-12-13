# action-approval

## ADDED Requirements

### Requirement: Pending proposals are noticeable
When a proposal is awaiting the user's decision, the extension SHALL signal this to the user without requiring them to open the extension first, and SHALL clear the signal when the proposal is accepted, rejected, or expires.

#### Scenario: Signal appears when a proposal arrives
- **WHEN** a proposal arrives while the approval view is not visible to the user
- **THEN** the extension shows a signal that a decision is waiting

#### Scenario: Signal clears after a decision
- **WHEN** the proposal is accepted, rejected, or expires
- **THEN** the signal is removed

### Requirement: Approval surface persists and can be moved aside
The approval view SHALL stay available while the user interacts with the page the proposal concerns, and SHALL NOT disappear merely because the user clicks or scrolls the page. The user SHALL be able to position the view so that it does not cover what they need to see.

#### Scenario: Interacting with the page does not dismiss a pending proposal
- **WHEN** a proposal is pending and the user clicks or scrolls the bridged page
- **THEN** the approval view and its Accept and Reject actions remain available

#### Scenario: User moves the view out of the way
- **WHEN** the approval view covers part of the page the user wants to see
- **THEN** the user can move it to another position without deciding the proposal

### Requirement: Approval decisions are made outside page content
The Accept and Reject actions SHALL be provided by a surface that page content cannot read, trigger, cover, or imitate. Scripts running in the bridged page SHALL NOT be able to accept or reject a proposal.

#### Scenario: Page scripts cannot decide a proposal
- **WHEN** a script in the bridged page attempts to activate the Accept or Reject action
- **THEN** the proposal remains pending and no action executes

#### Scenario: Page content cannot obscure the decision
- **WHEN** the bridged page draws content over the area where an approval action would appear
- **THEN** the user's Accept and Reject actions remain visible and operable

### Requirement: Proposal content leads with what will change
The approval view SHALL lead with the extension's own description of what will change, derived from the target element and the value, option, or destination involved. Text supplied by the agent SHALL be shown labelled as agent-provided and visually secondary. Technical details such as raw parameters and the time remaining SHALL be available but secondary.

#### Scenario: Extension-derived description comes first
- **WHEN** a proposal is displayed
- **THEN** the extension-derived description of the change is the most prominent content, with the agent-provided text labelled and less prominent

#### Scenario: Long values stay reachable
- **WHEN** a proposal carries a long value
- **THEN** the view shows a compact form by default and lets the user see the full value before deciding

### Requirement: Proposal target is indicated on the page
While a proposal is pending, the extension SHALL visually indicate the page element the proposal targets, bringing it into view and marking it so the user can match the proposal to the page. The indication SHALL NOT be interactive and SHALL be removed when the proposal is decided, expires, or the page navigates. When the target cannot be located, the approval view SHALL say so.

#### Scenario: Target is shown on the page
- **WHEN** a proposal that targets a known element is pending
- **THEN** that element is brought into view and visibly marked on the bridged page

#### Scenario: Indication is removed afterwards
- **WHEN** the proposal is accepted, rejected, or expires, or the page navigates
- **THEN** the on-page indication is removed

#### Scenario: Target cannot be located
- **WHEN** the targeted element no longer exists on the page
- **THEN** the approval view states that the target could not be found
