# browser-action-execution

## MODIFIED Requirements

### Requirement: User selects the bridged tab
The extension SHALL allow the user to select which open browser tab is bridged with the control server. The user SHALL be able to bridge the tab they are currently viewing with a single action. The extension SHALL also allow choosing among all open tabs, presented with identifiable information (title and/or URL), for tabs that are not currently in view.

#### Scenario: User selects a tab
- **WHEN** the user clicks on a tab in the extension's tab list
- **THEN** that tab becomes the bridged tab and all subsequent commands target it

#### Scenario: Tab list reflects current state
- **WHEN** the user opens the popup after pairing
- **THEN** the tab list shows all currently open browser tabs

#### Scenario: Bridge the tab being viewed
- **WHEN** the user triggers the "bridge this tab" action while viewing a tab
- **THEN** that tab becomes the bridged tab without the user choosing it from a list

## ADDED Requirements

### Requirement: Bridged tab is visibly indicated
The user SHALL be able to tell which tab is bridged without opening a list of tabs, and the indication SHALL be removed when the bridge ends because the tab is closed, a different tab is bridged, or the extension disconnects.

#### Scenario: Bridged tab is identifiable
- **WHEN** a tab is bridged
- **THEN** the user can identify it as the bridged tab from the browser's own interface

#### Scenario: Indication is cleared when the bridge ends
- **WHEN** the bridged tab is closed, another tab is bridged, or the extension disconnects
- **THEN** the previous tab no longer shows the bridged indication
