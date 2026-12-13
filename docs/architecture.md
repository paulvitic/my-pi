---
type: Reference
title: "Architecture Overview"
tags: [my-pi]
status: stable
---

# Architecture Overview

> **Status:** Describes the current POC plus forward-looking direction.
>
> Only the Connection Manager and Browser Extension exist today. Session Management,
> Knowledge MCP and Session Management are named in
> [proposal.md](../openspec/changes/project-restructure-and-documentation/proposal.md)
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
  - `navigate`: Navigate to URL
  - `read-field`: Read field value by selector
  - `write-field`: Write value to field by selector
- Enforce client-side safety controls
- Detect challenges (CAPTCHA/OTP) and notify user
- Handle service worker lifecycle (Chrome MV3)

**Current Status:** ✅ Implemented (POC complete)

**Technology:** Chrome Extension Manifest V3, vanilla JavaScript

### 3. Session Management Service (Future)

**Purpose:** Manage user sessions and authentication state across services.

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

### 5. MCP Agent Surface (Future — inside Connection Manager)

**Purpose:** Let AI agents drive the browser through MCP tool calls.

This is **not a separate service**. Per [ADR 003](/decisions/003-browser-control-evolution.md),
the MCP surface will be added to `services/connection-manager/` itself rather than built as
a proxying wrapper. One process will hold the outbound WebSocket connection to the
extension and the inbound MCP surface for agents.

**Responsibilities (added to the existing service):**
- Expose browser control capabilities as MCP tools
- Handle approval workflows for sensitive actions
- Provide context to agents about browser state

**Status:** 📋 Not started. No MCP layer is built yet; this change did not add one.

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
Connection Manager, so there is no proxy hop. Steps 1–2 and 7 are not built yet; steps 3–6
are today's shipped path over raw WebSocket frames.

1. **AI Agent** decides on action (e.g., "navigate to example.com") — *future*
2. **Agent-facing MCP surface** inside Connection Manager receives the tool call — *future*
3. Command dispatched over the service's WebSocket connection to the paired extension
4. **Extension** executes command in active tab
5. **Extension** returns result over the same connection
6. **Connection Manager** resolves the correlated pending command
7. Result returned to the **AI Agent** as an MCP tool response — *future*

### Approval Flow (for sensitive actions)

1. Agent (or current CLI/test caller) requests a sensitive action (e.g., form submission)
2. **Connection Manager** creates a proposal with a description
3. Proposal travels to the **Extension**, which surfaces it to the **User**
4. **User** approves or rejects in the extension popup
5. Decision flows back along the same path
6. If approved the command executes; if rejected an error is returned

## Safety Architecture

### Dual-Layer Safety Controls

**Server-Side (Connection Manager):**
- Refuses submit-like commands at protocol level
- Validates command structure before dispatch
- Logs all commands and outcomes

**Client-Side (Browser Extension):**
- Refuses submit-like commands independently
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
- **Runtime:** Node.js 22+
- **Package manager:** pnpm 9+
- **Language:** JavaScript (ES modules)
- **Testing:** Node.js built-in test runner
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
- [Browser Control POC](/browser-control.md) - Detailed POC documentation
- [ADRs](decisions/) - Architecture decision records

---

**Note:** This architecture document should be updated as the system evolves. Major architectural changes should include an ADR in the `decisions/` directory.