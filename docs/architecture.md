---
type: Reference
title: "Architecture Overview"
tags: [my-pi]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T18:48:12Z }
sources:
  - id: identity-service-doc
    resource: /identity-service.md
    title: Identity Service documentation

# Architecture Overview

> **Status:** Describes the current POC plus forward-looking direction.
>
> Only the Connection Manager, the Browser Extension and a single-user Agent Session Service
> exist today, plus passkey identity authentication inside the Agent Session Service
> (built but off by default). The multi-user direction is **decided on paper** — identity
> (passkeys with one-time invites), tenancy (per-user scope enforced inside services),
> browser-control sessions, deployment/domain/network and inference routing — in
> [ADR 005](/decisions/005-deployment-domain-and-network.md),
> [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) and
> [ADR 007](/decisions/007-inference-routing-provider-keys-and-privacy.md) (from the
> `platform-foundations-decisions` change); parts of the identity direction are now built.
> The Knowledge MCP still has no design beyond the D6 tenancy principle; its service design
> remains future work.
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
- Connect to the Connection Manager via WebSocket (server URL configurable under
  [ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md) D7; hard-coded to loopback today)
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
- Run one in-memory conversation per signed-in user (one implicit user when identity is off), on the model already configured for Pi; a conversation's session starts at that user's first message
- Let one run at a time use the local model (first come first served; others are told who has it), and stop runs that go on too long
- Give the agent only the browser-control tools (no shell or file tools) and a service-defined prompt
- Serve a local HTTP/SSE API and a chat page, protected against requests from other web pages
- Start the Connection Manager's MCP server as a child process of each conversation and print its
  pairing code on the console

**Current Status:** ✅ Implemented (local only; optional passkey login behind `IDENTITY_ENABLED=true`,
off by default — see [Identity Service](/identity-service.md); no queue, provider keys or remote
access). Each conversation starts its own Connection Manager process, so the pairing code
changes per conversation, and only one conversation at a time can have the browser tools (the extension is fixed to one port). The always-on, session-scoped redesign is recorded as a decision and
direction ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md), D11), not built.

**Technology:** TypeScript on Node.js (native type stripping), Pi SDK, `node:http`; chat page in
TypeScript compiled with `tsc` only.

### 2c. Session Extras (inside `services/agent-session/`) <a id="session-extras"></a>

**Purpose:** Give the agent new capabilities (cloud mail and calendar, GitHub, knowledge vault) one tool at a time,
without changing how the session is built and without a deployable per capability.
Decision record: [ADR 009](/decisions/009-session-extras.md). Runbook: [Agent Session Service](/agent-session-service.md#session-extras).

**It is not a separate layer.** For each conversation the service reads `session-extras.config.yaml` and gives the
Pi session three things: in-process tools (registered as `local__<tool>`), remote MCP services (handed to Pi's own
MCP client, appearing as `mcp__<service>__<tool>`), and one approval hook.

```
Agent -- any tool call --> Pi session (in the agent-session process)
                             |  approval hook: mutation-gated? ask the owner in the chat page, wait (approve / reject / timeout)
                             +--> local__<tool>        in-process handler (gets the owner's credential in its context)
                             +--> mcp__<service>__...  Pi's MCP client --> standalone MCP service (bearer header, 30 s timeout)
                             +--> mcp__browser_control__...  the browser tools (their own approval, in the extension)
```

**Current Status:** ✅ Built, off by default (`ENABLE_SESSION_EXTRAS=true`). No real integration uses it yet;
the registry ships empty.

### 3. Session Management Service (Future)

**Purpose:** Manage user identity and authentication state across services (the
single-user conversation host above does not cover these).

**Decided direction** ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md), D5/D6):
- Passkeys with one-time invite links; no passwords, no email service to operate
- Per-user tenancy: nothing may assume a single user; routing, audit logs and knowledge
  scope are per user, enforced inside services
- Browser-control sessions tie an authenticated user to their extension

**Still open:** agent credentials beyond the session bearer token; per-service session
scoping beyond the conversation owner check. Session persistence and token lifetimes are
implemented for the agent-session service (sessions in Postgres, 30-day sliding window).

**Status:** ⚠️ Partially built — the identity package and the agent-session auth wiring
exist (`IDENTITY_ENABLED=true`, off by default); no standalone session-management service yet

**Technology:** Node.js + PostgreSQL per [ADR 002](/decisions/002-database-choice.md);
see [Identity Service docs](/identity-service.md)

### 4. Knowledge MCP Service (Future)

**Purpose:** Provide per-user knowledge retrieval and storage capabilities via Model
Context Protocol.

**Decided constraint** ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md), D6):
the store is scoped per user with the scope enforced *inside the service* — never by
trusting the agent or a query it composes. A raw query MCP (e.g. raw Cypher) is not exposed
to family users; the tool surface is narrow (search, ingest). Whether Neo4j separates users
by database or partition is left to this service's design.

**Responsibilities:**
- Store and retrieve knowledge graphs
- Full-text search over a user's pages (semantic search is not planned for the first version)
- Integration with Neo4j for graph queries
- Expose knowledge tools via MCP

**Status:** 🟡 Built: the page store (per-user pages, links, full-text search, a read-only product scope) and the MCP
endpoint in `services/knowledge/` ([ADR 010](/decisions/010-knowledge-store-and-memory.md)). The endpoint serves six tools
(`kb_read`, `kb_search`, `kb_list`, `kb_write`, `kb_deprecate`, `kb_delete`) over Streamable HTTP at `/mcp`; every request
carries a short-lived signed token (`packages/service-token`) naming the user. Agent sessions reach it through
[session extras](#session-extras): the conversation's session is built with a token for its owner, reading memory is free,
and every save, deprecate or delete shows an approval card with the full text. Drafted, not built: product seed, memory
viewer, lint and the maintenance skill.

**Running it:** `docker compose -f docker-compose.dev.yml up -d neo4j`, then
`KNOWLEDGE_TOKEN_SECRET=<at least 32 bytes> pnpm start:knowledge` (port 8790, loopback only; `KNOWLEDGE_PORT`,
`KNOWLEDGE_HOST`, `NEO4J_URL/USER/PASSWORD`). Tests: `pnpm test:knowledge`. To give agent sessions memory, start the agent
session service with `KNOWLEDGE_URL` and the same `KNOWLEDGE_TOKEN_SECRET`, `ENABLE_SESSION_EXTRAS=true` and identity on
([runbook](/agent-session-service.md#session-extras)).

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

Session-extras tools that change something follow the same rules but are approved in the chat page by the
conversation's owner (see [Session Extras](#session-extras)).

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

### Future (Partly Decided)

Deployment direction is now recorded, though not built: LAN first but designed for remote,
one domain with DNS-challenge TLS, and the remote-access path deferred
([ADR 005](/decisions/005-deployment-domain-and-network.md)). Containerization and
service-to-service messaging remain **open**; the only recorded future-data decision is the
Neo4j / PostgreSQL split in [ADR 002](/decisions/002-database-choice.md).

Identity is decided on paper but unscoped and unbuilt: passkeys with one-time invites and
per-user tenancy ([ADR 006](/decisions/006-identity-tenancy-and-browser-control-sessions.md));
see [auth-model.md](/auth-model.md) for what exists today versus what is only decided.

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
- [ADR 009: Session Extras](/decisions/009-session-extras.md) - How new tools reach the agent (supersedes [ADR 008](/decisions/008-agent-tools-gateway.md))
- [ADRs](decisions/) - Architecture decision records

---

**Note:** This architecture document should be updated as the system evolves. Major architectural changes should include an ADR in the `decisions/` directory.