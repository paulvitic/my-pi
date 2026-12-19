---
type: Reference
title: "Architecture Overview"
tags: [my-pi]
status: stable
---

# Architecture Overview

> **Status:** Describes the current POC plus forward-looking direction.
>
> Only the Connection Manager, the Browser Extension and a single-user Agent Session Service
> exist today. Multi-user Session Management (identity) and the Knowledge MCP are named in
> [proposal.md](../openspec/changes/archive/2026-12-13-project-restructure-and-documentation/proposal.md)
> as future concerns but have no design, spec, or implementation. Nothing in the "Future"
> sections is committed work — treat them as placeholders that a later OpenSpec change
> must decide, not as a roadmap.
>
> There is no separate browser-control service: [ADR 003](/decisions/003-browser-control-evolution.md)
> decided the MCP surface goes **inside** the existing connection manager.

## Vision

An AI agent platform composed of specialized services that work together to provide browser automation, session management, and knowledge retrieval capabilities. The architecture follows a microservices pattern with clear separation of concerns.

## High-Level System Design

```
┌─────────────────────────────────────────────────────────────┐
│                     AI Agent (Pi SDK)                       │
│                  Orchestrates user interactions             │
└─────────────────────────────────────────────────────────────┘
                              │
                ┌─────────────┼─────────────┐
                │             │             │
        ┌───────▼──────┐ ┌───▼────┐
        │   Session    │ │Knowledge│
        │  Management  │ │   MCP   │
        │   Service    │ │ Service │
        └──────────────┘ └────────┘

                                    ┌─────────────────────┐
                                    │  Connection Manager  │
                                    │  (MCP surface added  │
                                    │   inside, per ADR 003)│
                                    └──────┬──────────────┘
                                           │
                                    ┌──────▼──────┐
                                    │   Browser   │
                                    │  Extension  │
                                    └─────────────┘
```

## Core Services

### 1. Connection Manager Service (`services/connection-manager/`)

**Purpose:** Manage WebSocket connections between AI agents and browser extensions.

**Responsibilities:**
- Accept WebSocket connections from browser extensions
- Handle pairing handshake with shared-token authentication
- Dispatch commands to connected extensions
- Maintain audit log of all actions
- Enforce safety controls (refuse dangerous commands)
- Track connection state and handle reconnections

**Current Status:** ✅ Implemented (POC complete)

**Technology:** Node.js + ws library, in-memory state

### 2. Browser Extension (`packages/browser-extension/`)

**Purpose:** Execute browser commands in the user's logged-in browser session.

**Responsibilities:**
- Connect to Connection Manager via WebSocket
- Execute commands in active browser tab:
  - Direct: `navigate`, `read-field`, `read-page` (visible text + numbered interactive elements)
  - Approved proposals only: `write-field`, `select-option`, `set-checkbox`, `click`, `submit`
- Enforce client-side safety controls: page mutations refused unless user-approved, and addresses
  the agent supplies opened only on the current site or a site the user allowed for the session
  ([Site Access Policy](/browser-control.md#site-access-policy))
- Detect challenges (CAPTCHA/OTP) and notify user
- Handle service worker lifecycle (Chrome MV3)

**Current Status:** ✅ Implemented (POC complete)

**Technology:** Chrome Extension Manifest V3, vanilla JavaScript

### 2b. Agent Session Service (`services/agent-session/`)

**Purpose:** Host an agent conversation on the Pi SDK and give a person a chat page to talk to it.
See the [runbook](/agent-session-service.md).

**Responsibilities:**
- Run one in-memory conversation for one hard-coded user, on the model already configured for Pi
- Give the agent only the browser-control tools (no shell or file tools) and a service-defined prompt
- Serve a local HTTP/SSE API and a chat page, protected against requests from other web pages
- Start the Connection Manager's MCP server as a child process of each conversation and print its
  pairing code on the console

**Current Status:** ✅ Implemented (single user, local only; no login, queue, provider keys or
remote access). Each conversation starts its own Connection Manager process, so the pairing code
changes per conversation; an always-on, session-scoped connection manager is a recorded design
direction, not built.

**Technology:** TypeScript on Node.js (native type stripping), Pi SDK, `node:http`; chat page in
TypeScript compiled with `tsc` only.

### 3. Session Management Service (Future)

**Purpose:** Manage user sessions and authentication state across services (identity and
multi-user concerns; the single-user conversation host above does not cover these).

**Responsibilities:**
- User identity and authentication
- Session persistence and recovery
- Multi-device session coordination
- Integration with external IdP (Identity Provider)

**Status:** 📋 Planned (future change)

**Technology:** TBD (likely Node.js + Postgres)

### 4. Knowledge MCP Service (Future)

**Purpose:** Provide knowledge retrieval and storage capabilities via Model Context Protocol.

**Responsibilities:**
- Store and retrieve knowledge graphs
- Semantic search over knowledge base
- Integration with Neo4j for graph queries
- Expose knowledge tools via MCP

**Status:** 📋 Planned (future change)

**Technology:** Node.js + Neo4j, MCP protocol

### 5. MCP Agent Surface (inside Connection Manager)

**Purpose:** Let AI agents drive the browser through MCP tool calls.

This is **not a separate service**. Per [ADR 003](/decisions/003-browser-control-evolution.md),
the MCP surface lives in `services/connection-manager/`: one process hosts the WebSocket server
the extension pairs with and the MCP tools on stdio, and the tools call the same
`dispatchCommand` / `proposeCommand` the CLI uses.

**Tools:** `status`, `navigate`, `read-page` (direct); `propose-write-field`, `propose-select`,
`propose-click`, `propose-submit` (wait for the user's decision in the extension popup).
Contract: the `agent-mcp-interface` capability spec.

**Status:** ✅ Implemented (stdio transport). HTTP transport and auto-approval policies are
not built. How to run it: [Browser Control](/browser-control.md).

Earlier documentation described a fifth service, `services/browser-control-mcp/`. That
plan was superseded — see the reversal note in ADR 003.

## Shared Packages

### Types Package (`packages/types/`)

**Purpose:** Shared message types and protocols used across services.

**Contents:**
- Command and result message definitions
- Serialization/deserialization utilities
- Type definitions for all message formats

### Browser Extension Package (`packages/browser-extension/`)

**Purpose:** Reusable Chrome extension code.

**Contents:**
- Service worker (background.js)
- Popup UI (popup.html, popup.js)
- Extension manifest

## Data Flow

### Command Execution Flow

Per [ADR 003](/decisions/003-browser-control-evolution.md), the MCP surface lives inside the
Connection Manager, so there is no proxy hop.

1. **AI Agent** decides on an action and calls an MCP tool
2. **MCP surface** inside Connection Manager translates it to `dispatchCommand` (reads) or
   `proposeCommand` (changes)
3. Message goes over the service's WebSocket connection to the paired extension
4. **Extension** executes (reads) or holds for approval (changes) in the bridged tab
5. **Extension** returns the result over the same connection
6. **Connection Manager** resolves the correlated pending command or proposal
7. Result returned to the **AI Agent** as an MCP tool response

### Approval Flow (every page mutation)

1. Agent (or the CLI/test caller) proposes an entry, selection, click or submit
2. **Connection Manager** creates a proposal with a description and records it in the audit log
3. Proposal travels to the **Extension**, which shows the user the target and value or link
   destination it derived itself
4. **User** accepts or rejects in the extension popup (or it expires)
5. Decision flows back along the same path
6. If accepted the action executes and its outcome is returned; if rejected or expired,
   nothing changes and the agent is told so

## Safety Architecture

### Dual-Layer Safety Controls

**Server-Side (Connection Manager):**
- Refuses direct page mutations and unknown submit-like commands; mutations must be proposals
- Validates command structure before dispatch
- Logs all commands and outcomes

**Client-Side (Browser Extension):**
- Refuses direct page mutations independently (`approval-required`)
- Detects challenges (CAPTCHA/OTP) and pauses execution
- Clears sensitive data on disconnect
- No persistent storage of credentials or tokens

### Audit Logging

- Append-only log of all commands and results
- In-memory for POC (no persistence)
- Tracks: timestamp, command, outcome, correlation ID
- Used for debugging and security review

## Deployment Model

### Current (POC)

- **Local development:** All services run on localhost
- **Single machine:** No distributed deployment
- **In-memory state:** No external databases required

### Future (Undecided)

Deployment, containerization, and service-to-service messaging are **not decided**. The
only recorded future-data decision is the Neo4j / PostgreSQL split in
[ADR 002](/decisions/002-database-choice.md); how processes are packaged and communicated
with remains open. Identity work is likewise unscoped — see
[auth-model.md](/auth-model.md).

The restructuring change explicitly lists "setting up CI/CD or deployment infrastructure"
as a non-goal.

## Technology Stack

### Current
- **Runtime:** Node.js 22.18+ (native TypeScript type stripping)
- **Package manager:** pnpm 9+
- **Language:** TypeScript for new code, JavaScript for the existing code, which migrates incrementally
  ([ADR 004](/decisions/004-typescript-as-project-language.md)); ES modules throughout
- **Testing:** Node.js built-in test runner; jsdom for page tests; `pnpm typecheck` for TypeScript
- **Browser extension:** Chrome Manifest V3

### Planned (direction only)
- **Databases:** PostgreSQL (operational data), Neo4j (knowledge graph) — per ADR 002,
  recorded as a decision but not implemented
- **Protocols:** MCP (Model Context Protocol) for AI agent integration

No containerization, orchestration, or queueing technology has been selected.

## Design Principles

1. **Separation of concerns:** Each service has a clear, single responsibility
2. **Protocol-driven:** Services communicate via well-defined message protocols
3. **Safety by default:** Multiple layers of validation and control
4. **Auditability:** All actions logged for security and debugging
5. **Gradual evolution:** POC validates patterns before production implementation
6. **Shared types:** Common message definitions prevent drift between services

## Related Documentation

- [Database Strategy](/database-strategy.md) - Data persistence decisions
- [Auth Model](/auth-model.md) - Identity and authentication approach
- [Browser Control](/browser-control.md) - Detailed POC documentation
- [ADRs](decisions/) - Architecture decision records

---

**Note:** This architecture document should be updated as the system evolves. Major architectural changes should include an ADR in the `decisions/` directory.