# Spec Delta

## Purpose

Lets users trigger written procedures (skills) in their conversation with an explicit command, without giving the agent any ability to read files or to load skills by itself.

## ADDED Requirements

### Requirement: A user message can invoke a configured skill

When a user message starts with `/skill:<name>` and a configured skill has that name, the agent SHALL receive that skill's instructions together with any text after the name as the user's request. Any other message SHALL reach the agent unchanged, including `/skill:` followed by an unknown name.

#### Scenario: Known skill
- **WHEN** a user sends `/skill:sample check this`
- **THEN** the agent's turn contains the skill's instructions and the request "check this"

#### Scenario: Unknown skill
- **WHEN** a user sends `/skill:nothing-here`
- **THEN** the message reaches the agent as ordinary text and nothing is loaded

### Requirement: The agent cannot load skills or read files by itself

Skills SHALL NOT be announced to the model, and the agent SHALL have no tool that reads files. A skill's instructions SHALL reach the agent only through a user's explicit command.

#### Scenario: Skills not announced
- **WHEN** a conversation starts with skills configured
- **THEN** the agent's instructions do not list them

#### Scenario: No file access added
- **WHEN** skills are configured
- **THEN** the agent's tool list is unchanged (no `read`, no shell)

### Requirement: Only configured skills exist for the agent

A conversation SHALL contain only the skills from the session extras configuration. Skills installed on the host for the developer's own Pi, or in the working directory, SHALL NOT be available.

#### Scenario: Host skills isolated
- **WHEN** the host has Pi skills installed and a conversation starts
- **THEN** none of them can be invoked in it

### Requirement: Available skills can be listed for the owner

The service SHALL provide a list of the configured skills (name and one-line description) to an authenticated owner so the chat page can offer them. When identity is enabled the listing SHALL require the owner's token.

#### Scenario: Listing
- **WHEN** a signed-in user requests the skill list
- **THEN** the configured skills' names and descriptions are returned

#### Scenario: Unauthenticated listing refused
- **WHEN** identity is enabled and the request has no valid token
- **THEN** it is refused
