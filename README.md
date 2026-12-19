# my-pi

AI agent platform for browser automation and knowledge management.

## Overview

This project is evolving from a browser control proof-of-concept into a multi-service platform that enables AI agents to:

- Control logged-in browser sessions safely
- Query and manage a knowledge graph
- Execute actions with human approval where needed

## Current State

The codebase currently contains a working **Browser Control POC** that demonstrates:

- WebSocket control channel between local server and Chrome extension
- Safe command execution in logged-in browser tabs
- Approval workflow for sensitive actions
- Audit logging and safety controls

## Architecture

This is a **pnpm monorepo** organized as:

```
my-pi/
├── services/           # Deployable units (microservices)
│   └── connection-manager/   # WebSocket server for browser control
├── packages/           # Shared libraries
│   ├── types/                # Message type definitions
│   └── browser-extension/    # Chrome MV3 extension
├── api/                # API contracts (future)
├── apps/               # Frontend applications (future)
└── docs/               # Documentation and architecture decisions
```

**Key architectural decisions:**
- [ADR 001: Monorepo Structure](docs/decisions/001-monorepo-structure.md) - Why pnpm workspaces
- [ADR 002: Database Choice](docs/decisions/002-database-choice.md) - Neo4j + PostgreSQL strategy
- [ADR 003: Browser Control Evolution](docs/decisions/003-browser-control-evolution.md) - Connection Manager + MCP split

## Quick Start

See **[Quick Start Guide](docs/quick-start.md)** for complete instructions on running all services, database containers, and testing scenarios.

**Most common commands:**

```bash
# Install dependencies
pnpm install

# Run tests
pnpm test

# Start agent session service (simplest option)
pnpm start:agent
# Chat page: http://127.0.0.1:8787

# For full stack with identity enabled:
docker compose -f docker-compose.dev.yml up -d
pnpm migrate:identity
IDENTITY_ENABLED=true DATABASE_URL=postgres://my_pi:dev_only_not_secret@localhost:5432/my_pi_identity pnpm start:agent
```

The Quick Start guide covers:
- Running services without vs. with authentication
- Setting up the Postgres development container
- Applying database migrations and minting invite tokens
- Testing browser control with the Chrome extension
- Troubleshooting common issues

## Project Structure

```
my-pi/
├── services/
│   └── connection-manager/       # WebSocket control server
│       ├── index.js              # Main server implementation
│       ├── audit-log.js          # Audit logging
│       ├── cli.js                # CLI interface
│       └── package.json          # Service dependencies
├── packages/
│   ├── types/                    # Shared message types
│   │   └── package.json
│   └── browser-extension/        # Chrome MV3 extension
│       ├── manifest.json
│       ├── background.js         # Command execution
│       ├── popup.html/js         # Status UI
│       └── package.json
├── tests/                        # Test suite (87 tests)
├── docs/                         # Documentation
│   ├── architecture.md           # System design overview
│   ├── database-strategy.md      # Data persistence approach
│   ├── auth-model.md             # Identity and security model
│   ├── browser-control.md        # POC implementation details
│   ├── troubleshooting.md        # Common issues and solutions
│   └── decisions/                # Architecture Decision Records
│       ├── 001-monorepo-structure.md
│       ├── 002-database-choice.md
│       └── 003-browser-control-evolution.md
├── openspec/                     # OpenSpec workflow artifacts
└── pnpm-workspace.yaml          # Workspace configuration
```

## Development

### Running Tests

```bash
# Run all tests from root
pnpm test

# Run tests for specific service
cd services/connection-manager && pnpm test

# Run specific test file
node --test tests/server-dispatch.test.js
```

### Building

```bash
# Build all packages (the agent session service compiles its chat page with tsc)
pnpm build

# Type checking (TypeScript service, chat page and TypeScript tests)
pnpm typecheck
```

### Code Style

New code is TypeScript (see [ADR 004](docs/decisions/004-typescript-as-project-language.md));
existing JavaScript migrates incrementally. Node 22.18+ runs `.ts` files directly (type stripping),
so there is no build step for Node code; `pnpm typecheck` does the checking.
- Shared compiler options in `tsconfig.base.json`
- Strict mode, and erasable-only syntax (no enums, namespaces or parameter properties)

## Safety Features

The browser control system enforces safety at multiple layers:

- **No auto-submit**: Refuses submit-like commands on both server and extension
- **Challenge detection**: Pauses on CAPTCHA/OTP detection and notifies user
- **Approval required**: Sensitive actions require explicit user confirmation
- **In-memory only**: No persistent storage of sensitive data
- **Audit logging**: All commands logged with outcomes

See [Browser Control POC](docs/browser-control.md) for detailed safety model.

## Documentation

Documentation lives in [`docs/`](docs/index.md), an OKF v0.2 knowledge vault managed by
the `okf-knowledge` skill:

- **[Architecture Overview](docs/architecture.md)** - current system design and multi-service direction
- **[Database Strategy](docs/database-strategy.md)** - Neo4j + PostgreSQL decision (recorded, not implemented)
- **[Auth Model](docs/auth-model.md)** - what pairing does today; identity work still open
- **[Browser Control POC](docs/browser-control.md)** - the implementation that works today
- **[Troubleshooting](docs/troubleshooting.md)** - common issues and fixes
- **[Architecture Decision Records](docs/decisions/)** - decisions with context and rationale
- **[Vault index](docs/index.md)** / [update log](docs/log.md) - full listing and change history

## Roadmap

### Phase 1: Foundation ✅ (Current)
- ✅ Monorepo restructure with pnpm workspaces
- ✅ Browser control POC migrated to new structure
- ✅ Documentation consolidated and architecture documented
- ✅ Browser control MCP surface with approval-gated page changes
- ✅ Agent session service: single-user chat on the Pi SDK with the browser tools (`pnpm start:agent`)

### Phase 2: Session Management (Next)
- [ ] User authentication via external IdP
- [ ] Persistent session storage (PostgreSQL)
- [ ] Multi-device support

### Phase 3: Knowledge MCP
- [ ] Knowledge graph service (Neo4j)
- [ ] Semantic search capabilities
- [ ] Integration with OKF skill

### Phase 4: Browser Control MCP
- [ ] MCP tool interface over Connection Manager
- [ ] Approval workflow through agent harness
- [ ] Enhanced safety controls

See [OpenSpec changes](openspec/changes/) for active work.

## Contributing

This project uses [OpenSpec](https://github.com/) for specification-driven development:

1. **Propose**: Create a change proposal in `openspec/changes/`
2. **Design**: Document technical approach and decisions
3. **Implement**: Follow tasks from the proposal
4. **Archive**: Move completed changes to archive

All architectural decisions are captured as ADRs in `docs/decisions/`.

## License

[TODO: Add license information]

## Support

For issues and questions:
- Check [Troubleshooting Guide](docs/troubleshooting.md)
- Review [Architecture Documentation](docs/architecture.md)
- Search existing [OpenSpec changes](openspec/changes/)

---

**Built with ❤️ using OpenSpec and pnpm workspaces**