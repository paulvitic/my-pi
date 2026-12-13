# Design

## Context

See proposal.md — Why. The current protocol has two message types flowing over the WebSocket: `command` (server→extension) and `result` (extension→server), correlated by UUID. The extension executes commands immediately upon receipt after safety checks. There is no user-interaction step between command arrival and execution. This change introduces a three-message proposal flow that inserts human decision-making into the pipeline while preserving the existing direct-command path.

## Goals / Non-Goals

**Goals:**
- Define propose/approve/reject protocol as additive to existing messages
- Extension presents proposals in popup with clear description and Accept/Reject
- Timeout handling for unanswered proposals
- Audit log coverage for all proposal outcomes
- Foundation for future chat-driven AI agent interaction

**Non-Goals:**
- Chat UI or LLM integration (future change)
- Proposal batching or queuing multiple proposals simultaneously
- Persistent proposal storage across sessions
- Browser notification-based approvals (popup-only for POC; notifications are a future enhancement)

## Decisions

### 1. One-phase vs two-phase approval

Chose **one-phase**: server sends `propose`, user decides, extension either executes and returns `result`, or returns rejection `result`. No separate `execute` round-trip from server.

**Rationale**: Fewer messages, less state to track, extension already has all safety checks. The server doesn't need to re-dispatch — it proposed, user approved, extension ran it. Simpler protocol means simpler tests.

**Alternative considered**: Two-phase (propose → approval-response → execute → result). More explicit separation of concerns but adds latency and complexity without benefit when the extension is the sole executor. May revisit if multiple executors are introduced later.

Note: The spec mentions an `execute` message type for forward compatibility, but the POC implementation uses one-phase. The `execute` type can be added when needed without breaking anything.

### 2. Proposal timeout: 60 seconds

Proposals expire after 60 seconds of no user decision. On expiry, extension sends `{ type: 'result', id, outcome: 'failure', data: { error: 'proposal-timeout' } }` and clears the pending proposal.

**Rationale**: Long enough for user to read description and decide; short enough that stale proposals don't accumulate. Matches typical human interaction timescales.

**Alternative considered**: No timeout (wait forever) — risks stuck state if popup is closed. 30 seconds — too tight for users who step away briefly.

### 3. Pending proposal storage

Service worker maintains a `Map<proposalId, { name, params, description, timer }>` for pending proposals. Only one proposal can be pending at a time (new proposals while one is pending are rejected with "busy" outcome). This simplifies UI and prevents confusion.

**Rationale**: Single-proposal constraint matches the POC's single-user, single-tab model. Queue semantics would require UI for managing multiple decisions.

### 4. Popup approval panel design

When a proposal arrives, the popup switches to an approval view showing:
- Action description (human-readable text from server)
- Command name and parameters (collapsed/expandable for transparency)
- Target tab info
- Countdown timer showing remaining time
- Accept (green) and Reject (red) buttons

The panel replaces the normal status view until decided or expired. After decision, returns to normal view with result feedback.

**Alternative considered**: Notification + separate approval page — better for headless/background use but significantly more complex for POC. Popup is sufficient since user is expected to be watching during controlled sessions.

### 5. Audit log integration

Each proposal generates an audit entry at proposal time with `{ commandId, name, target, dispatchOutcome: 'proposed', description }`. On decision, the entry is updated with `{ approvalDecision: 'accepted'|'rejected'|'expired', executionOutcome? }`. Uses existing `AuditLog.updateExecutionOutcome()` pattern extended with approval fields.

### 6. Message contract additions

```javascript
// Server -> Extension
{ type: 'propose', id: string, name: string, params: object, description: string }

// Extension -> Server  
{ type: 'result', id: string, outcome: 'success'|'failure'|'rejected', data?: object }
// outcome='rejected' for user rejection
// outcome='failure' with data.error='proposal-timeout' for expiry
// outcome='success'/'failure' same as existing for execution results
```

Reuses existing `result` message type rather than adding `approval-response`. The `outcome` field distinguishes proposal outcomes from execution outcomes. This keeps the message surface smaller.

## Risks / Trade-offs

- **Popup must be open to approve** → If user closes popup, proposals timeout after 60s. Mitigation: document that popup should remain open during controlled sessions. Future: Chrome notifications with action buttons or side panel.
- **Single-proposal constraint limits throughput** → Can't queue multiple actions for batch approval. Acceptable for POC; future change can add queue semantics.
- **Service worker suspension loses pending proposals** → Same risk as tab bridging. Proposals in the Map are lost on suspension. Mitigation: short timeout (60s) means window of loss is small. User re-triggers action if needed.
- **No way to distinguish "user rejected" from "execution failed" at server level without checking outcome field** → Server code must handle `outcome: 'rejected'` distinctly. Documented in message contract. Tests will verify both paths.
- **Description quality depends on server** → Garbage descriptions mean poor user decisions. For POC, server constructs descriptions programmatically. Future AI agent will generate natural-language descriptions.