# chat-web-ui Specification

## Purpose

Defines the static chat page: what a person sees while chatting, including streamed replies, plain-language tool activity, the pending-approval notice, error handling, and starting a new conversation.

## Requirements

### Requirement: Single static chat page
The service SHALL serve one self-contained chat page that loads no external network resources.

#### Scenario: Page loads
- **WHEN** the user opens the service's address in a browser
- **THEN** the chat page loads and shows an empty conversation or the existing one

### Requirement: Streamed conversation view
The page SHALL show the user's messages and the agent's replies in order, with the reply text appearing as it streams. The input SHALL be disabled while a run is active, and a stop control SHALL be available during a run.

#### Scenario: Reply streams in
- **WHEN** the agent replies
- **THEN** the text appears progressively in the conversation

#### Scenario: Input locked while running
- **WHEN** a run is active
- **THEN** the message input and send control are disabled and a stop control is shown

#### Scenario: History restored
- **WHEN** the page is reloaded
- **THEN** the earlier conversation is shown again

### Requirement: Tool activity is visible in plain language
While the agent uses a tool, the page SHALL show a short plain-language status line, for example that it is reading the page or navigating. Tool arguments and results SHALL NOT be shown.

#### Scenario: Reading a page
- **WHEN** the agent calls the read-page tool
- **THEN** a status line says it is reading the page, and it clears or completes when the tool finishes

### Requirement: Pending approval is clearly indicated
When the agent calls a tool that needs the user's approval, the page SHALL say that the agent is waiting for the user's approval in the browser extension and SHALL make clear that nothing will change until they decide. The page SHALL NOT itself offer a way to approve.

#### Scenario: Waiting for approval
- **WHEN** a propose tool is running
- **THEN** the page shows that approval is needed in the browser extension

#### Scenario: Approval is not available in the page
- **WHEN** an approval is pending
- **THEN** the page offers no approve or reject control

### Requirement: Errors and busy states are explained
The page SHALL show errors reported by the service in plain language, including that the model is unavailable or the browser extension is not connected, and SHALL remain usable afterwards.

#### Scenario: Model unavailable
- **WHEN** the service reports an error because the model could not be reached
- **THEN** the page shows an understandable message and the input becomes usable again

### Requirement: Start a new conversation
The page SHALL provide a control to start a new conversation, available only while no run is active.

#### Scenario: New chat
- **WHEN** the user starts a new conversation while idle
- **THEN** the conversation view is cleared
