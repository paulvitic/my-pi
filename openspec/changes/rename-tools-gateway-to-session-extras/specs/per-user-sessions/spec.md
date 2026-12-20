## MODIFIED Requirements

### Requirement: Credentialed tools use the session's own user

The session extras SHALL build credentialed remote services for the session's user when the session is created, so they are available from the user's first message.

#### Scenario: Credentialed service on the first message
- **WHEN** a user who has stored a service credential sends their first message
- **THEN** that service's tools are available in the conversation with that user's credential
