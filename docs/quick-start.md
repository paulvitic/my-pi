---
type: Runbook
title: "Quick Start: Running my-pi Services"
description: How to start all my-pi services and database containers for local development
tags: [my-pi, development, docker, postgres]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T18:48:25Z }
sources:
  - id: package-json
    resource: ../package.json
    title: Root package.json scripts
  - id: docker-compose
    resource: ../docker-compose.dev.yml
    title: Development Docker Compose configuration
  - id: identity-doc
    resource: /identity-service.md
    title: Identity Service documentation
  - id: agent-doc
    resource: /agent-session-service.md
    title: Agent Session Service documentation
---

# Quick Start: Running my-pi Services

How to start my-pi for local development. Pick the one case you need.

## Which process do I need?

| I want to... | Run | Do not run |
|---|---|---|
| Chat with the assistant, with or without browser control | the chat service (`pnpm start:agent`) | `pnpm dev:server` |
| Chat with sign-in (passkeys) | Postgres, then the chat service with identity on | `pnpm dev:server` |
| Test the browser extension without the chat | `pnpm dev:server` | the chat service |

The chat service starts its own browser-control server by itself. `pnpm dev:server` is a separate copy of that server for testing the extension on its own. Both use port 8765, so running them together leaves the assistant without browser tools.

## Prerequisites

- Node.js 22+ and pnpm 9+, managed by [mise](https://mise.jdx.dev/)
- Docker Desktop, only for the sign-in case (Postgres)
- Chrome, to load the extension

Install dependencies once:

```bash
pnpm install
```

## 1. Chat without sign-in

Start the service:

```bash
pnpm start:agent
```

Then:

1. Open http://127.0.0.1:8787
2. Send a first message, for example "hello". The conversation (and its browser tools) start now, and the service console prints a pairing code.
3. For browser control, load the extension (see [Browser Control](/browser-control.md)), enter that code in the extension popup, and choose the tab to use.
4. After **New chat** the service restarts its browser-control server for the next conversation, so the pairing code changes. Enter the new code.

Each signed-in user has their own conversation, kept in memory only. Only one conversation at a time has the browser tools, and only one person at a time can use the local model: if someone else is using it, the page says who and asks you to try again in a moment. See [Agent Session Service](/agent-session-service.md) for configuration.

## 2. Chat with sign-in (identity)

Use this to test accounts, invites and passkeys.

Start the database:

```bash
docker compose -f docker-compose.dev.yml up -d
```

Apply the migrations:

```bash
pnpm migrate:identity
```

Create a one-time invite. It prints a single-use URL for registration:

```bash
pnpm mint-invite
```

Start the service with identity on:

```bash
IDENTITY_ENABLED=true DATABASE_URL=postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity pnpm start:agent
```

The service refuses to start if `DATABASE_URL` is missing or the database cannot be reached; it never falls back to no sign-in. The log says `Identity: enabled`.

Open the chat page at the same host as `IDENTITY_ORIGIN` (for example http://localhost:8787), not the `127.0.0.1` URL printed at start-up, because passkeys treat `localhost` and `127.0.0.1` as different sites.

Rate limiting on the sign-in endpoints exists in `packages/identity` but is not yet hooked into the server. See [Identity Service](/identity-service.md).

To start over with a clean identity database:

```bash
pnpm db:reset
```

This wipes the Postgres volume and re-applies migrations. Mint a new invite afterwards, and delete the old `localhost` passkeys in your password manager.

## 3. Extension testing without the chat

Only for testing the browser-control server and extension on their own. Stop the chat service first.

```bash
pnpm dev:server
```

1. In Chrome open `chrome://extensions/`, turn on Developer mode, choose **Load unpacked**, and select `packages/browser-extension/`.
2. The extension connects to `ws://127.0.0.1:8765`. Enter the pairing code printed in the server console (a new random code at every start).

See [Browser Control](/browser-control.md) for the safety model.

## Commands

| Command | Purpose |
|---------|---------|
| `pnpm start:agent` | Start the chat service |
| `pnpm dev:server` | Standalone connection manager (testing only) |
| `pnpm kill:port` | Stop whatever holds port 8765 |
| `pnpm migrate:identity` | Apply identity migrations |
| `pnpm mint-invite` | Create a one-time invite |
| `pnpm db:reset` | Reset the dev identity database |
| `pnpm test` | All tests (no model needed) |
| `pnpm typecheck` | Type check everything |
| `pnpm build` | Build the chat page |

## Environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | 8787 | Chat page port on loopback (`0` picks a free one) |
| `BROWSER_CONTROL_PORT` | 8765 | Browser-control server port (the extension expects 8765) |
| `MAX_RUN_MS` | 1200000 | A run longer than this (milliseconds) is stopped automatically |
| `AGENT_SESSION_MODEL` | Pi's default | Model as `provider/model-id` |
| `IDENTITY_ENABLED` | false | Require passkey sign-in (needs `DATABASE_URL`) |
| `DATABASE_URL` | none | Postgres connection string for identity |
| `IDENTITY_ORIGIN` | `http://localhost:<PORT>` | Origin WebAuthn verifies against |

The standalone connection manager also reads `PORT` (default 8765) and `PAIRING_CODE_FILE`.

## Troubleshooting

### The assistant says it cannot use my browser

Port 8765 is probably held by another browser-control process. The chat page shows a notice and the service console says which port. Stop the other process, then click **New chat**:

```bash
pnpm kill:port
```

### Port already in use

Same cause. The connection manager prints one line naming the port; free it with the command above.

### The sign-in screen never appears

Check the start-up log for `Identity: enabled`. If `IDENTITY_ENABLED=true` was set but the database is missing or unreachable the service refuses to start and names the problem. Make sure Postgres is up and migrated:

```bash
docker compose -f docker-compose.dev.yml ps
```

### Database connection failed

Start it again and look at the logs:

```bash
docker compose -f docker-compose.dev.yml up -d
```

```bash
docker compose -f docker-compose.dev.yml logs postgres
```

### Extension will not connect

1. Check the pairing code matches the one the service (or standalone server) printed.
2. Make sure nothing blocks port 8765.
3. Reload the extension at `chrome://extensions/`.

More fixes: [Troubleshooting Guide](/troubleshooting.md).

## Related

- [Agent Session Service](/agent-session-service.md)
- [Identity Service](/identity-service.md)
- [Browser Control](/browser-control.md)
- [Architecture Overview](/architecture.md)
- [Database Strategy](/database-strategy.md)
