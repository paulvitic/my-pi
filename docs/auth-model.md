---
type: Reference
title: "Authentication & Authorization Model"
tags: [my-pi]
status: stable
---

# Authentication & Authorization Model

> **Status:** Partially implemented. Only the browser-extension pairing handshake exists
> today, described below from shipped code. User identity, agent identity, IdP
> integration, and RBAC are **not designed and not decided** — see "Not Yet Decided".
>
> **Sources:** `services/connection-manager/index.js`, `services/connection-manager/cli.js`,
> `openspec/specs/safety-controls/spec.md`. An earlier draft of this document described a
> full identity architecture that was never agreed; it has been removed.

## What Exists Now

### Browser Extension Pairing

The Connection Manager authenticates extension connections with a shared pairing code.

```
1. Server starts and generates a pairing code (randomBytes(4), 8 hex chars)
2. CLI prints the code to the terminal
3. User loads the extension in Chrome and enters the code
4. Extension sends { type: 'pair', token }
5. Server compares against its code; replies pair-ack success|invalid-token
6. Unpaired clients are rejected for subsequent commands
```

**Actual properties** (from `index.js`):

- The code is **static for the server's lifetime** — there is no expiry, no TTL, and no
  rotation while the process runs. A restart mints a new one.
- It is a **shared secret**, not one-time. The same code pairs any number of clients;
  there is no per-user limit and no consumption-on-use.
- The token **is transmitted over the WebSocket** in the `pair` message and stored on the
  connected-client state. The connection is loopback-bound (`127.0.0.1:8765`), which is
  the actual mitigation, not secrecy of the token in transit.
- Pairing state is **in-memory only** and lost on restart.
- When run as the MCP server (`mcp-stdio.js`), the code is printed to stderr and written to a
  0600 file (`$XDG_RUNTIME_DIR/my-pi/pairing-code`, removed on exit) because the harness may
  hide stderr. No MCP tool returns it: tool output passes through an agent that reads
  untrusted pages.

This is appropriate for a local POC where the trust boundary is the user's own machine.
It is not an authentication model for a multi-user service.

### Safety Controls (Enforced, Not Authentication)

Distinct from identity, but enforced at the same layer per
[`specs/safety-controls/spec.md`](../openspec/specs/safety-controls/spec.md):

- No page mutation runs without the user's explicit approval in the extension popup; direct
  mutation commands are refused server-side (`index.js`, `dispatchCommand`) and by the extension
- Execution pauses on CAPTCHA/OTP challenges and resumes only after the user resolves them
- Sensitive field values stay in memory for the session; never persisted to disk

## Not Yet Decided

The following appear in no artifact, spec, or code. They are recorded as **open questions**
so that a future change must answer them explicitly rather than inheriting guesses.

| Area | Open question |
|---|---|
| User identity | Is there a human-user identity at all? Federated IdP, or local trust? |
| Agent identity | Do AI agents need distinct credentials, and how are they scoped? |
| Token lifetimes | Access/refresh expiry, idle timeout — all unspecified |
| Authorization model | RBAC? Scopes? Which resources exist to protect? |
| IdP selection | No provider chosen; none evaluated against requirements |
| Session persistence | Where sessions live once state outgrows memory |
| Compliance posture | No regulatory target has been set for this project |

If any of these become real requirements, propose them in an OpenSpec change and record
the outcome here or as an ADR. Do not backfill them from this file.

## Related Documentation

- [Architecture Overview](/architecture.md) - System design context
- [Browser Control](/browser-control.md) - Current implementation details
- [ADR: Database Choice](/decisions/002-database-choice.md) - Where session data would live