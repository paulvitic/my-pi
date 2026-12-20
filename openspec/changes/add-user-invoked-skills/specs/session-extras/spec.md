# Spec Delta

## ADDED Requirements

### Requirement: Configuration can add skill directories

The session extras configuration MAY list skill directories, relative to the configuration file. Skills found there SHALL be available in each conversation started after the configuration is read, without changing the session-building code. A missing directory or an invalid skill file SHALL be reported to the operator and SHALL NOT stop the conversation or the other extras.

#### Scenario: Skill directory added by configuration
- **WHEN** a directory containing a valid skill is listed and a new conversation starts
- **THEN** that skill can be invoked in that conversation

#### Scenario: Bad skill directory
- **WHEN** a listed directory does not exist
- **THEN** the console reports it and the conversation still works
