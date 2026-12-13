# Spec Delta

## Purpose

Defines how deterministic browser-control commands (navigate, read field, write field) are executed inside the user's active tab using their existing logged-in session, and what success and failure results look like.

## ADDED Requirements

### Requirement: Commands execute in the user's active tab
The extension SHALL execute received commands against the user's currently active browser tab, using the session and cookies already present in that tab, without requesting or handling credentials.

#### Scenario: Command runs against active tab
- **WHEN** a valid command is received and a tab is active
- **THEN** the extension performs the action in that tab within the user's existing authenticated session

#### Scenario: No active tab available
- **WHEN** a valid command is received but no usable tab is available
- **THEN** the extension returns a "no target" outcome without performing any action

### Requirement: Supported command set
The extension SHALL support a minimal deterministic command set for this proof of concept: navigate to a URL, read the value of a named field, and write a value into a named field.

#### Scenario: Navigate command
- **WHEN** a navigate command with a target URL is executed
- **THEN** the active tab loads that URL and the extension reports completion or a navigation error

#### Scenario: Read field command
- **WHEN** a read-field command targeting an existing form field is executed
- **THEN** the extension returns the field's current value as the result

#### Scenario: Write field command
- **WHEN** a write-field command with a target field and value is executed
- **THEN** the extension sets the field's value and reports success or failure

### Requirement: Execution results are structured
Every executed command SHALL produce a structured result indicating success or a specific failure reason, so the server can react deterministically.

#### Scenario: Field not found
- **WHEN** a read or write command targets a field that does not exist in the page
- **THEN** the extension returns a "field not found" failure outcome rather than a silent no-op