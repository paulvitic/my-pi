# user-memory Specification

## Purpose

Defines what the user can rely on when the agent has a memory: it is theirs alone, reading it is free, and nothing is added, changed or removed without their explicit confirmation.

## Requirements

### Requirement: The agent's memory is the signed-in user's own

When memory is available, the agent in a user's conversation SHALL read and search only that user's memory plus the shared product knowledge. The user SHALL be the conversation's owner and SHALL NOT be selectable by the agent.

#### Scenario: Two users, two memories
- **WHEN** users A and B each ask their agent what it remembers about "food"
- **THEN** each agent sees only that user's own pages

### Requirement: Reading memory needs no confirmation

Reading, listing and searching memory SHALL run without asking the user.

#### Scenario: Search without a card
- **WHEN** the agent searches memory
- **THEN** no approval card appears and the results are returned

### Requirement: Every change to memory is confirmed by the owner

Before a page is created, replaced, deprecated or deleted, the chat page SHALL show the owner a card stating the action and the page path; for a write it SHALL show the full title and text that would be saved. The change SHALL happen only if the owner approves.

#### Scenario: Save needs approval
- **WHEN** the agent asks to save a page
- **THEN** the card shows the path, title and text; the page is stored only after the owner approves

#### Scenario: Rejection stores nothing
- **WHEN** the owner rejects the card
- **THEN** nothing is stored and the agent is told not to retry the same change

#### Scenario: Delete is described as permanent
- **WHEN** the agent asks to delete a page
- **THEN** the card says the page will be removed and cannot be restored

### Requirement: Memory being unavailable does not break the chat

If memory cannot be offered (no signed-in user, not configured, service down), the conversation SHALL continue without memory tools and the operator SHALL be told.

#### Scenario: Service down at conversation start
- **WHEN** a conversation starts while the knowledge service is unreachable
- **THEN** the chat works without memory tools and the console reports it
