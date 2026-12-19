# browser-action-execution Specification

## Purpose

Defines how deterministic browser-control commands (navigate, read field, read page, and approved page mutations) are executed inside a user-selected bridged tab using their existing logged-in session, how that tab is selected and changed, which sites the agent may open (the current site, or one the user allowed for the session), and what success and failure results look like.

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

### Requirement: A site is an exact origin
The extension SHALL treat two web addresses as the same site only when their scheme, host and port are all equal. Only `http` and `https` addresses are web addresses that may be opened.

#### Scenario: Different scheme, host or port means a different site
- **WHEN** the current site is `https://example.com` and a navigate command targets `http://example.com`, `https://www.example.com`, or `https://example.com:8443`
- **THEN** each is treated as a new site and refused

#### Scenario: Only web addresses can be opened
- **WHEN** a navigate command targets a `javascript:`, `data:`, `file:`, `blob:`, `chrome:` or other non-`http(s)` address
- **THEN** it is refused, no site access request is recorded for it, and the user is never offered a way to allow it

### Requirement: Navigation is limited to allowed sites
The extension SHALL carry out a `navigate` command only when the target's site is the site of the bridged tab's current page or a site the user has allowed for this session. For any other target it SHALL NOT start the navigation or contact the target unless the user allows the site, and SHALL record a site access request.

#### Scenario: Navigating within the current site
- **WHEN** the bridged tab shows a page on `https://app.example.com` and a navigate command targets another path on `https://app.example.com`
- **THEN** the navigation proceeds as before

#### Scenario: Navigating to a site the user already allowed
- **WHEN** the user has allowed `https://docs.example.org` for this session and a navigate command targets it
- **THEN** the navigation proceeds

#### Scenario: Malformed address
- **WHEN** a navigate command carries an address that cannot be parsed
- **THEN** it is refused with an `invalid-url` outcome and nothing is recorded

#### Scenario: Tab with no current site
- **WHEN** the bridged tab shows a blank or browser-internal page and a navigate command targets a web address that has not been allowed
- **THEN** it is refused and recorded like any other new site

#### Scenario: A navigate proposal the user accepts
- **WHEN** the user accepts a proposal to navigate to an address
- **THEN** the navigation proceeds, because the user has seen and approved the destination, and the address's origin is added to the sites allowed for this session

### Requirement: A navigation to a new site waits for the user's decision
For a target that needs the user's permission, the extension SHALL hold the `navigate` command open for up to 60 seconds waiting for the user's decision. If the user allows the site in that time, the navigation SHALL proceed and the command succeed. Otherwise the command SHALL return a failure outcome `origin-not-allowed` that names the origin, says whether the user declined or did not decide in time, and tells the agent that the user must allow the site in the extension before it tries again.

#### Scenario: New site, the user allows it while the command waits
- **WHEN** a navigate command targets `https://example.org`, which is neither the current site nor allowed, and the user allows it in the popup within 60 seconds
- **THEN** nothing was sent to that site before the decision, then the tab navigates and the command returns success

#### Scenario: New site, the user declines
- **WHEN** the user dismisses the request while the command is waiting
- **THEN** the tab is not navigated, no request goes to that site, and the command returns `origin-not-allowed` naming the origin and saying the user declined

#### Scenario: New site, no decision in time
- **WHEN** 60 seconds pass without a decision
- **THEN** the tab is not navigated, the command returns `origin-not-allowed` naming the origin and saying the user did not decide in time, and the request stays listed for a later decision

#### Scenario: The session ends while the command waits
- **WHEN** the user disconnects, bridges another tab, or the bridged tab closes while a command is waiting
- **THEN** the tab is not navigated and the command returns `origin-not-allowed`

#### Scenario: The refusal tells the agent what to do
- **WHEN** a navigation is refused
- **THEN** the failure carries a plain message saying the user must click to allow the site in the extension, that the agent should wait until the user says they have, and then try again

### Requirement: Site access requests are decided by the user in the extension
The extension SHALL show each pending site access request in its popup with the site's origin and let the user allow the site for this session or dismiss the request. Allowing adds the origin to the sites allowed for this session and removes the request; dismissing only removes it. Requests SHALL be listed once per origin and the list SHALL be bounded. When a request arrives while the popup is closed, the extension SHALL notify the user that the assistant is waiting for a decision.

#### Scenario: Request is shown and allowed
- **WHEN** a navigation to `https://example.org` is waiting and the user opens the popup and chooses to allow it
- **THEN** the popup lists `https://example.org` as a request until the choice is made, then the site is allowed, the request disappears, and the waiting command proceeds

#### Scenario: Allowed after the command gave up
- **WHEN** the user allows a listed request after the waiting command already returned a refusal
- **THEN** the site is allowed and a repeated navigate command to it proceeds, without the earlier command being carried out

#### Scenario: Request is dismissed
- **WHEN** the user dismisses a request
- **THEN** the request disappears, any command waiting for it returns a refusal, the site is not allowed, and a repeated navigate command waits for a decision again

#### Scenario: Repeated refusals do not pile up
- **WHEN** the same origin is refused several times
- **THEN** the popup shows a single request for it, and the list never grows without limit

#### Scenario: User is notified when the popup is closed
- **WHEN** a request is recorded while the popup is not open
- **THEN** the user receives a notification that names the site and stays until acted on, with the same two choices as the popup: allow for this session, or not now

#### Scenario: Deciding from the notification
- **WHEN** the user chooses *Allow for this session* or *Not now* on a notification
- **THEN** that request is decided exactly as if it had been decided in the popup, and the notification is removed

#### Scenario: A decision elsewhere removes the notification
- **WHEN** a request is decided in the popup, replaced by newer requests, or ended by the session ending
- **THEN** its notification is removed

#### Scenario: A notification cannot decide anything else
- **WHEN** a notification choice arrives for a request that is no longer pending, or for any notification the extension did not create for a request
- **THEN** nothing is allowed or changed

### Requirement: Allowed sites last only for the session
The set of sites allowed by the user SHALL be kept in the extension's memory only and SHALL be cleared, together with any pending requests, when the user disconnects, when a different tab is bridged, when the bridged tab is closed, and whenever the extension restarts. It SHALL NOT be written to storage and SHALL NOT be sent to the server.

#### Scenario: Cleared on disconnect
- **WHEN** the user disconnects the extension
- **THEN** all allowed sites and pending requests are gone

#### Scenario: Cleared when the bridged tab changes
- **WHEN** the user bridges a different tab or the bridged tab is closed
- **THEN** all allowed sites and pending requests are gone

#### Scenario: Not persisted
- **WHEN** the extension restarts
- **THEN** no site is allowed except the one the bridged tab is on
