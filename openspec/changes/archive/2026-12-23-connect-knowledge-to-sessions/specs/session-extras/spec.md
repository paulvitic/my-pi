# Spec Delta

## ADDED Requirements

### Requirement: A remote service can receive the owner's identity token

When a remote service is configured to receive the owner's identity, session extras SHALL send `Authorization: Bearer <token>`. The token SHALL be signed with the configured secret, name the conversation's owner as subject, be addressed to that service, expire after the configured lifetime, and be built when the conversation's session is built.

#### Scenario: Token carries the owner
- **WHEN** a conversation starts for signed-in user A with such a service configured
- **THEN** the service's requests carry a valid token whose subject is A

### Requirement: A service needing an identity token is left out when it cannot get one

If the owner is unknown or the signing secret is not configured, a service configured for an identity token SHALL be left out of the conversation and the operator SHALL be told why.

#### Scenario: No owner or no secret
- **WHEN** identity is off or the secret is not set
- **THEN** the service's tools are not offered in that conversation and the console says why

#### Scenario: Expired token reported plainly
- **WHEN** the service answers 401 because the token expired
- **THEN** the agent receives a result saying the session expired and a new chat is needed, and the conversation continues
