# safety-controls

## REMOVED Requirements

### Requirement: No auto-submit

**Reason:** The blanket refusal of submit-like commands is superseded by the stricter, simpler rule "No unapproved mutation": because some sites treat ordinary text entry as a submission, verb-based classification cannot distinguish safe from unsafe mutations. Submission becomes a human-approved action under universal mutation approval rather than a categorically refused one.

**Migration:** The new "No unapproved mutation" requirement (added in this same change) covers submission: it executes only after explicit user acceptance in the extension popup, and unapproved or undecided mutations are refused and logged. Existing CLI and test consumers that exercised submit refusal move to asserting refusal-without-approval instead of refusal-always.

## ADDED Requirements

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
