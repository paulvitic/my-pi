# browser-action-execution Specification

## Purpose

Defines how deterministic browser-control commands (navigate, read field, read page, and approved page mutations) are executed inside a user-selected bridged tab using their existing logged-in session, how that tab is selected and changed, and what success and failure results look like.

## Requirements

### Requirement: Commands execute in the user's active tab
The extension SHALL execute received commands against a user-selected bridged browser tab, using the session and cookies already present in that tab, without requesting or handling credentials. The bridged tab is selected explicitly by the user from a list of open tabs. If no tab has been selected, the extension SHALL NOT execute any command and SHALL return a "no target" outcome.

#### Scenario: Command runs against bridged tab
- **WHEN** a valid command is received and a tab has been selected as the bridged tab
- **THEN** the extension performs the action in that tab within the user's existing authenticated session

#### Scenario: No bridged tab selected
- **WHEN** a valid command is received but no tab has been selected for bridging
- **THEN** the extension returns a "no target" outcome without performing any action

#### Scenario: Bridged tab closed
- **WHEN** the bridged tab is closed by the user or browser
- **THEN** the extension notifies the user, clears the tab binding, and returns "no target" for subsequent commands until a new tab is selected

### Requirement: Supported command set
The extension SHALL support a deterministic command set: navigate to a URL, read the value of a named field, and read the page (see the page-reading requirement) as direct commands; and write a value into a field, choose a select option, set a checkbox or radio, click an element, and submit a form as page mutations. Page mutations SHALL execute only as accepted proposals (see action-approval) and SHALL be refused when received as direct commands.

#### Scenario: Navigate command
- **WHEN** a navigate command with a target URL is executed
- **THEN** the active tab loads that URL and the extension reports completion or a navigation error

#### Scenario: Read field command
- **WHEN** a read-field command targeting an existing form field is executed
- **THEN** the extension returns the field's current value as the result

#### Scenario: Write field command
- **WHEN** a write-field action is executed after the user accepted its proposal, with a target field (selector or element index) and value
- **THEN** the extension sets the field's value and reports success or failure

#### Scenario: Direct mutation command refused
- **WHEN** the extension receives a direct command for a page mutation such as write-field or click
- **THEN** it returns an "approval-required" failure and does not touch the page

#### Scenario: Stale element index
- **WHEN** an approved action addresses an element index that no longer matches the page since the last read
- **THEN** the extension returns a "stale-element-index" failure rather than guessing another element

### Requirement: User selects the bridged tab
The extension SHALL allow the user to select which open browser tab is bridged with the control server. The selection SHALL be presented as a list of currently open tabs with identifiable information (title and/or URL).

#### Scenario: User selects a tab
- **WHEN** the user clicks on a tab in the extension's tab list
- **THEN** that tab becomes the bridged tab and all subsequent commands target it

#### Scenario: Tab list reflects current state
- **WHEN** the user opens the popup after pairing
- **THEN** the tab list shows all currently open browser tabs

### Requirement: Bridged tab can be changed without reconnecting
The user SHALL be able to change the bridged tab at any time while connected and paired, without disconnecting from the control server. The WebSocket connection SHALL remain alive across tab switches.

#### Scenario: Switch bridged tab mid-session
- **WHEN** the user selects a different tab while already paired and connected
- **THEN** the new tab becomes the bridged tab, the WebSocket connection remains open, and subsequent commands target the new tab

### Requirement: Execution results are structured
Every executed command SHALL produce a structured result indicating success or a specific failure reason, so the server can react deterministically.

#### Scenario: Field not found
- **WHEN** a read or write command targets a field that does not exist in the page
- **THEN** the extension returns a "field not found" failure outcome rather than a silent no-op

### Requirement: Page reading exposes visible content and interactive structure
The extension SHALL support a read-page command that returns the bridged tab's visible text together with a numbered list of its interactive elements (links, buttons, form inputs), each identified by label and type, so that an agent can locate targets without knowing selectors in advance. Values of password-type fields SHALL be redacted from the output.

#### Scenario: Read page command
- **WHEN** a read-page command is executed against the bridged tab
- **THEN** the extension returns the page's visible text and a numbered list of interactive elements with their labels and types

#### Scenario: Password values redacted in page reads
- **WHEN** a read-page command executes on a page containing a password input field
- **THEN** the returned output identifies the field's presence but does not include its value
