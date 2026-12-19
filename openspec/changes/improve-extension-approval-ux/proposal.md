# Proposal

## Why

User acceptance testing of the browser-control MCP surface (`add-browser-control-mcp-surface`) worked end to end against a real logged-in web app, but the extension's popup is the weak link:

- **Proposals are easy to miss.** Nothing signals a waiting proposal unless the popup is already open, and the popup closes whenever the user clicks the page it is asking about.
- **The approval view is cluttered and leads with the wrong thing.** The agent's free-text description comes first; the extension's own, trustworthy description of what will change comes second. Raw JSON and a countdown compete for space.
- **It is unclear what a proposal targets.** The user has to map a field name in the popup onto the page by eye.
- **Choosing the tab is clumsy.** Bridging a tab means picking it out of a list of every open tab, even though the user is usually looking at the right one, and nothing shows which tab is bridged.

These are usability gaps in a safety-critical step: the user's accept or reject decision is only as good as what they can see and how easily they can reach it.

## What Changes

Requirements only at this stage. Design and implementation choices (which Chrome surface hosts the approval, how the bridged tab is indicated, how the page is highlighted) are deliberately left open and will be decided in the design artifact.

- **Noticeable proposals:** a waiting proposal is signalled to the user without opening anything, and the signal clears when the proposal is decided or expires.
- **Persistent, movable approval surface:** the approval view stays available while the user looks at the page, and the user can move it out of the way.
- **Trust boundary:** the approval surface is outside page content, so a page cannot accept, reject, cover or spoof it.
- **Clearer proposal content:** the extension-derived description of the change leads; the agent's text is shown as agent-provided and secondary; technical details are secondary; full values stay reachable.
- **Target indication on the page:** the element a proposal targets is visually indicated on the bridged page while the proposal is pending.
- **Easier bridging:** the user can bridge the tab they are viewing in one action, and can tell which tab is bridged without opening a list.

Out of scope: auto-approval, batching or remembering approvals, changes to the pairing flow, any change to the MCP tools or the wire protocol, and the proposal/approval *semantics* (what requires approval is unchanged).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `action-approval`: adds requirements for noticing a pending proposal, a persistent and movable approval surface, a page-independent trust boundary, content ordering and density, and on-page indication of the target element.
- `browser-action-execution`: the bridged-tab selection requirement gains a one-action "bridge the tab I am viewing" path and a visible indication of which tab is bridged.

## Impact

- **Code:** `packages/browser-extension/` (popup, service worker, possibly a new extension page or injected visual layer, manifest permissions). No changes to `services/connection-manager/` or `packages/types/`.
- **Permissions:** the manifest may gain permissions depending on the design chosen; any addition must be justified there.
- **Tests:** the popup and background tests change with the approval surface; page-side highlighting is testable with the existing jsdom fixtures.
- **Documentation:** `docs/browser-control.md` ("Known Gaps" lists popup UX) updated at archive time.

## Open Questions for Design

- Which Chrome surface hosts approvals: popup window, side panel, in-page, or a combination — constrained by the trust-boundary requirement.
- How the bridged tab is indicated (icon badge, title, tab group) and how invasive that may be to the user's tabs.
- How the on-page target indication is drawn so it carries no interactive controls.
- Whether a notification with accept/reject actions has a role alongside the main surface.

## Notes for when this is picked up

Collected since the change was first drafted (acceptance testing of the agent session service and an outside review of the design):

- The approval step is made *more* trustworthy by building its text from the page itself (target element, origin, exact value) and by highlighting the target; the agent's own wording should stay secondary. The extension already derives a summary from the last page read; the highlight is the missing half.
- Approvals should be bound to what the user saw (element, value, origin) and re-checked immediately before the action runs, in case the page changed in between.
- Reviewers pointed at a side panel or a marked tab group as ways to keep the surface visible and the bridged tab obvious; both are candidates for the open design question above.
- A visible stop control in the extension itself, not only on the chat page, was suggested.
- Many proposals in a row (a long form) are tiring to review one by one; reviewable batches with a separate final submit are an idea to weigh against the safety model. Auto-approval remains out of scope here.
- Sequencing: where approvals are shown (extension, chat page, or both) interacts with the web chat frontend, so the platform decisions in the parked `platform-foundations-decisions` change come first.
- Acceptance testing of the site access policy found the popup's lifetime to be a recurring friction: it closes whenever it loses focus, so a pending request (or proposal) can disappear from under the user, and when it is reopened the first click was sometimes lost. Notification buttons are a stopgap for site requests (they now carry the same two choices). A surface that stays open (side panel, or a movable window) would remove the problem for every decision, which is the strongest reason to pick one in this change.
