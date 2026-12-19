# Tasks: Wire Identity Startup in Agent Session

## 1. Configuration at startup

- [ ] 1.1 Extend `LoadedConfig` in `services/agent-session/src/index.ts` with `identityEnabled` (parse `IDENTITY_ENABLED`, default false) and `databaseUrl` (`DATABASE_URL`, empty string when unset)
- [ ] 1.2 Add startup validation: when `identityEnabled` and `databaseUrl` is empty, throw a plain-language error naming `DATABASE_URL` before any listener opens
- [ ] 1.3 Document the new env vars in the `index.ts` header comment block

## 2. Adapter + route construction

- [ ] 2.1 When identity enabled: create a `pg.Pool` from `databaseUrl`, wrap in `PostgresDatabaseAdapter` (import from `packages/identity` adapters/postgres — add it to the package's public exports if not already re-exported)
- [ ] 2.2 Add a short-timeout connectivity check (~3s, one trivial query); on failure throw with the driver message; do not open the HTTP listener
- [ ] 2.3 Derive WebAuthn relying-party config (`rpName` "my-pi", `rpID`/origin from listen host/port; optional `IDENTITY_ORIGIN` env override) and build auth routes via `createAuthRoutes()`
- [ ] 2.4 Pass `auth: { enabled: true, adapter }`, `authRoutes`, `onAudit` (structured log per authenticated request), and `revokeSessions` (delegates to adapter) into `startServer()`

## 3. Lifecycle

- [ ] 3.1 Ensure the service's `close()` path ends the Postgres pool when identity was enabled (no leaked handles; process exits cleanly)
- [ ] 3.2 Verify `pnpm start:agent` without `IDENTITY_ENABLED` behaves exactly as before (no DB connection attempted) — manual smoke test

## 4. Tests

- [ ] 4.1 Unit test: config parsing — `IDENTITY_ENABLED=true/false/unset` + `DATABASE_URL` present/absent produce expected `LoadedConfig` and validation errors
- [ ] 4.2 Integration test: with identity enabled against a real Postgres (docker-compose), starting the service via `startService()` yields a server where protected endpoints reject missing tokens and `/api/auth/challenge` responds
- [ ] 4.3 Integration test: `IDENTITY_ENABLED=true` with unreachable DB fails startup and opens no listener
- [ ] 4.4 Integration test: authenticated run through the production path carries `userId` attribution end-to-end (spec: agent-session-runtime delta)

## 5. Docs alignment

- [ ] 5.1 Update `docs/quick-start.md`: remove the "Known gap" callout from Scenario 2 Step 4 once this change is deployed; document `IDENTITY_ORIGIN` if added
- [ ] 5.2 Update `docs/identity-service.md`: mark `IDENTITY_ENABLED`/`DATABASE_URL` as wired in the env-var table; add `IDENTITY_ORIGIN` row
- [ ] 5.3 Note in Quick Start troubleshooting that identity-enabled startup requires `pnpm db:migrate` first