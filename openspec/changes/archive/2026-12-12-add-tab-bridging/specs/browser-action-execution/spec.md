# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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