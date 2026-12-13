# browser-action-execution

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Page reading exposes visible content and interactive structure
The extension SHALL support a read-page command that returns the bridged tab's visible text together with a numbered list of its interactive elements (links, buttons, form inputs), each identified by label and type, so that an agent can locate targets without knowing selectors in advance. Values of password-type fields SHALL be redacted from the output.

#### Scenario: Read page command
- **WHEN** a read-page command is executed against the bridged tab
- **THEN** the extension returns the page's visible text and a numbered list of interactive elements with their labels and types

#### Scenario: Password values redacted in page reads
- **WHEN** a read-page command executes on a page containing a password input field
- **THEN** the returned output identifies the field's presence but does not include its value
