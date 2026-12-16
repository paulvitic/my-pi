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
The extension SHALL carry out a `navigate` command only when the target's site is the site of the bridged tab's current page or a site the user has allowed for this session. For any other target it SHALL NOT start the navigation or contact the target, SHALL return a failure outcome `origin-not-allowed` that names the origin and tells the agent the user must allow it, and SHALL record a site access request for the user.

#### Scenario: Navigating within the current site
- **WHEN** the bridged tab shows a page on `https://app.example.com` and a navigate command targets another path on `https://app.example.com`
- **THEN** the navigation proceeds as before

#### Scenario: Navigating to a site the user already allowed
- **WHEN** the user has allowed `https://docs.example.org` for this session and a navigate command targets it
- **THEN** the navigation proceeds

#### Scenario: Navigating to a new site is refused
- **WHEN** a navigate command targets `https://attacker.example/` and that origin is neither the current site nor allowed
- **THEN** the tab is not navigated, no request goes to that site, the outcome is `origin-not-allowed` naming `https://attacker.example`, and a site access request is recorded

#### Scenario: The refusal tells the agent what to do
- **WHEN** a navigation is refused
- **THEN** the failure carries a plain message saying the user must allow the site in the extension before the agent tries again

#### Scenario: Malformed address
- **WHEN** a navigate command carries an address that cannot be parsed
- **THEN** it is refused with an `invalid-url` outcome and nothing is recorded

#### Scenario: Tab with no current site
- **WHEN** the bridged tab shows a blank or browser-internal page and a navigate command targets a web address that has not been allowed
- **THEN** it is refused and recorded like any other new site

#### Scenario: A navigate proposal the user accepts
- **WHEN** the user accepts a proposal to navigate to an address
- **THEN** the navigation proceeds, because the user has seen and approved the destination, and the address's origin is added to the sites allowed for this session

### Requirement: Site access requests are decided by the user in the extension
The extension SHALL show each pending site access request in its popup with the site's origin and let the user allow the site for this session or dismiss the request. Allowing adds the origin to the sites allowed for this session and removes the request; dismissing only removes it. Requests SHALL be listed once per origin and the list SHALL be bounded. When a request arrives while the popup is closed, the extension SHALL notify the user that the assistant is waiting for a decision.

#### Scenario: Request is shown and allowed
- **WHEN** a navigation to `https://example.org` was refused and the user opens the popup and chooses to allow it
- **THEN** the popup lists `https://example.org` as a request until the choice is made, then the site is allowed and the request disappears, and a repeated navigate command to it proceeds

#### Scenario: Request is dismissed
- **WHEN** the user dismisses a request
- **THEN** the request disappears, the site is not allowed, and a repeated navigate command is refused again

#### Scenario: Repeated refusals do not pile up
- **WHEN** the same origin is refused several times
- **THEN** the popup shows a single request for it, and the list never grows without limit

#### Scenario: User is notified when the popup is closed
- **WHEN** a request is recorded while the popup is not open
- **THEN** the user receives a notification that the assistant wants to open the site and is waiting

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
