---
type: Runbook
title: "Quick Start: Running my-pi Services"
description: How to start all my-pi services and database containers for local development
tags: [my-pi, development, docker, postgres]
status: stable
generated: { by: pi/claude-sonnet-5-5, at: 2026-12-20T17:42:45Z }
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

This guide covers how to start the various my-pi services and supporting database containers for local development. Choose the scenario that matches what you're testing.

## Prerequisites

- Node.js 22+ (managed by [mise](https://mise.jdx.dev/))
- pnpm 9+ (installed via mise)
- Docker Desktop (for running Postgres container)
- Chrome browser (for loading the extension when testing browser control)

Install dependencies first:

```bash
pnpm install
```

## Scenario 1: Agent Session Only (No Identity)

Use this for quick testing of the chat interface without authentication overhead.

```bash
# Start the agent session service
pnpm start:agent

# Chat page will be available at: http://127.0.0.1:8787
```

**What you get:**
- Local chat interface on port 8787
- Browser-control tools (if extension is paired)
- No authentication required
- Conversations in memory only

See [Agent Session Service](/agent-session-service.md) for configuration options and browser-control pairing details.

## Scenario 2: Full Stack with Identity Enabled

Use this when testing user authentication, invite system, or identity-aware features.

### Step 1: Start Postgres Container

```bash
# Start the development database
docker compose -f docker-compose.dev.yml up -d
```

This starts a PostgreSQL 16 container with:
- Database: `my_pi_identity`
- User: `my_pi`
- Password: `dev_only_not_secret`
- Port: `5432`
- Persistent volume: `pgdata`

Verify it's running:

```bash
docker compose -f docker-compose.dev.yml ps
```

### Step 2: Apply Database Migrations

```bash
# Run identity service migrations
pnpm migrate:identity
```

This applies all SQL files in `migrations/*.sql` in order.

### Step 3: Mint an Invite Token

```bash
# Create a one-time invite for beta access
pnpm mint-invite
```

The command outputs a single-use invite URL. Copy it for registration.

### Step 4: Start the Agent Session Service

```bash
# Set environment variables and start agent session
IDENTITY_ENABLED=true \
DATABASE_URL=postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity \
pnpm start:agent
```

The service refuses to start when `IDENTITY_ENABLED=true` but `DATABASE_URL` is missing
or the database cannot be reached — it never silently downgrades to an unauthenticated
service. Startup logs a line confirming identity is enabled.

**What you get:**
- Chat interface requiring bearer token authentication
- User accounts stored in Postgres
- Passkey-based login via WebAuthn
- Session tokens with 30-day sliding expiration

Not yet mounted in production code: rate limiting on auth endpoints (the limiter
exists in `packages/identity` but is not hooked into the HTTP server; tracked as a
follow-up change).

See [Identity Service](/identity-service.md) for architecture details and the full adapter contract.

### Resetting the Identity Database

Long UAT sessions pile up test users, passkeys and sessions. To start clean:

```bash
pnpm db:reset
```

This drops the `pgdata` volume, restarts Postgres, and reapplies migrations. Then mint a new invite with `pnpm mint-invite`.

After a reset, delete the old `localhost` passkeys in your password manager. They point at users that no longer exist and will make sign-in fail.

WebAuthn treats `localhost` and `127.0.0.1` as different sites. Open the chat page at the same host as `IDENTITY_ORIGIN` (for example `http://localhost:8787`), not the `127.0.0.1` URL printed at startup.

## Scenario 3: Connection Manager + Extension Testing

Use this when testing browser control functionality independently. **Do not run it at the same time as the agent session service** (Scenarios 1 and 2): the service starts its own browser-control server on the same port, and whichever starts second cannot, so the assistant would have no browser tools (the chat page says so).

### Terminal 1: Start Connection Manager

```bash
# Development mode with hot reload
pnpm dev:server

# Or production mode
pnpm start:server
```

Server listens on port 8765 for WebSocket connections from the extension.

### Terminal 2: Load Chrome Extension

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable "Developer mode" (top right toggle)
3. Click "Load unpacked"
4. Select the `packages/browser-extension/` directory
5. Extension connects automatically to `ws://127.0.0.1:8765`
6. Enter the pairing code printed in the server console — it is a fresh random code
generated at each startup (`Pairing code: …`), not a fixed value

See [Browser Control](/browser-control.md) for detailed setup and safety model.

## Useful Commands Reference

| Command | Purpose |
|---------|---------|
| `pnpm build` | Build all packages (compiles TypeScript chat page) |
| `pnpm test` | Run all tests (no model required) |
| `pnpm typecheck` | TypeScript type checking across project |
| `pnpm start:agent` | Start agent session service |
| `pnpm dev:server` | Start connection manager in dev mode |
| `pnpm start:server` | Start connection manager in production mode |
| `pnpm migrate:identity` | Apply identity database migrations |
| `pnpm mint-invite` | Create a one-time beta access invite |
| `pnpm db:reset` | Wipe the dev Postgres volume, restart it, and re-apply migrations (fresh identity DB). Also delete old passkeys for `localhost` in your password manager. |
| `pnpm kill:port` | Kill process holding port 8765 |
| `docker compose -f docker-compose.dev.yml up -d` | Start Postgres container |
| `docker compose -f docker-compose.dev.yml down` | Stop Postgres container |
| `docker compose -f docker-compose.dev.yml logs -f` | View Postgres logs |

## Environment Variables

### Agent Session Service

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | 8787 | Chat page port on loopback (`0` = auto-assign) |
| `BROWSER_CONTROL_PORT` | 8765 | Browser-control server port |
| `AGENT_SESSION_MODEL` | Pi's default | Override model as `provider/model-id` |
| `IDENTITY_ENABLED` | false | Enable passkey authentication on protected endpoints (`true` requires `DATABASE_URL`) |
| `DATABASE_URL` | — | Postgres connection string for identity persistence (required when `IDENTITY_ENABLED=true`; also used by `migrate:identity` and `mint-invite`) |
| `IDENTITY_ORIGIN` | `http://localhost:<PORT>` | Origin WebAuthn verifies against; override for non-loopback deployments |

### Connection Manager

| Variable | Default | Purpose |
|----------|---------|---------|
| `PAIRING_CODE_FILE` | generated per run | Where the MCP server writes its pairing code (mode 0600) |
| `PORT` | 8765 | WebSocket server port |

## Troubleshooting

### Port Already in Use

If a service reports that port 8765 is already in use (the connection manager prints one plain line; the agent session service logs it and the chat page says the browser tools are not available):

```bash
# Find and kill process on port 8765
pnpm kill:port

# Or manually find it
lsof -ti:8765 | xargs kill -9
```

### Identity Login Screen Never Appears

If you started the agent with `IDENTITY_ENABLED=true` but the service came up
unauthenticated, check the startup log: identity enablement logs an explicit
`Identity: enabled` line. If the flag was set but `DATABASE_URL` was missing or the
database unreachable, the service refuses to start with a `ConfigError` naming the
missing variable — it never falls back to unauthenticated mode. Ensure Postgres is
running (`docker compose -f docker-compose.dev.yml up -d`) and migrated
(`pnpm migrate:identity`).

### Registration Succeeds but the Page Returns to the Login Screen

Fixed in the stray-login-mount change. If it recurs, check that `chat-ui.ts` passes `storage: window.sessionStorage` to `mount` and that nothing else calls `mountLogin` at module load.

### Database Connection Failed

Ensure Postgres container is running:

```bash
docker compose -f docker-compose.dev.yml ps

# If stopped, restart it
docker compose -f docker-compose.dev.yml up -d

# Check logs if needed
docker compose -f docker-compose.dev.yml logs postgres
```

### Extension Won't Connect

1. Verify connection manager is running (`pnpm dev:server`)
2. Check pairing code matches in both console and extension popup
3. Ensure no firewall blocking port 8765
4. Try refreshing the extension at `chrome://extensions/`

See [Troubleshooting Guide](/troubleshooting.md) for more solutions.

## Related Documentation

- [Agent Session Service](/agent-session-service.md) — Full service documentation
- [Identity Service](/identity-service.md) — Authentication architecture
- [Browser Control](/browser-control.md) — Extension and WebSocket setup
- [Architecture Overview](/architecture.md) — System design
- [Database Strategy](/database-strategy.md) — Persistence decisions