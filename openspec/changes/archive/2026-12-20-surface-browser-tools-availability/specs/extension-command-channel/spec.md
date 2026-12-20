# Spec Delta

## ADDED Requirements

### Requirement: Port-in-use start failure is reported plainly
When the connection-manager cannot listen because its port is already in use, it SHALL exit with a single plain-language message that names the port and says that another instance is probably running. It SHALL NOT print an unhandled error stack trace.

#### Scenario: Second instance started
- **WHEN** a second connection-manager is started while the port is held
- **THEN** it prints one message naming the port and the likely cause and exits with a non-zero status
