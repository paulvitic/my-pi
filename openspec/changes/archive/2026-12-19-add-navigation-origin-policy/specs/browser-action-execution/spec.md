# browser-action-execution

## ADDED Requirements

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
