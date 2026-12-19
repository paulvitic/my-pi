# Design: mount-rate-limiter-on-auth-endpoints

## Context

See proposal.md — Why. Current state (verified in code):

- `packages/identity/src/rate-limit.ts` exports `SlidingWindowRateLimiter`
  (`isAllowed` / `consume` / `remaining` / `retryAfterSeconds` / `reset`). It is
  exported from the package index but **never instantiated** anywhere.
- `/api/auth/*` is dispatched in `services/agent-session/src/server.ts`: the prefix is
  gated on `authOptions.enabled`, then handed to `createAuthRoutes(...)` from
  `auth-routes.ts`. Three POST endpoints exist: `challenge`, `register` (consumes the
  invite), `login`.
- The service is single-process by design (ADR 006 household scale). No reverse proxy,
  no external cache. `req.socket.remoteAddress` is currently unused anywhere.
- Existing startup validation pattern: `loadConfig()` + `validateIdentityConfig()` throw
  `ConfigError` before any listener opens; identity wiring lives in `startService()`
  (`services/agent-session/src/index.ts`).

## Goals / Non-Goals

**Goals:**
- Enforce the existing spec'd limits with per-IP buckets and correct 429/Retry-After shape.
- Keep the identity-off path byte-for-byte unchanged (limiter never constructed).
- Configurable limits via env vars with fail-fast validation.

**Non-Goals:**
- Distributed rate limiting (Redis etc.) — explicitly out of scope at household scale;
  documented as a known limitation instead.
- Limiting non-auth endpoints (`/api/messages` etc.) — separate concern.
- Persistent counters or audit of throttled requests (beyond the standard request log).
- Trusting `X-Forwarded-For` — see D2.

## Decisions

### D1 — Mount inside `createAuthRoutes`, not in server dispatch

The limiter check goes at the top of `AuthRouteHandler.handle()` (after the method/content
checks, before body parsing), keyed per bucket. Rationale:

- All three endpoints funnel through one function; one gate covers them without touching
  `server.ts` routing again.
- Failure accounting needs knowledge of the endpoint's outcome (success vs. rejected
  verification/invite), which only the route handlers have. The handler can
  `consume()` selectively after producing its response.
- Keeps `server.ts` generic; the limiter is an identity-domain concern and lives behind
  `createAuthRoutes` options.

`createAuthRoutes` gains an optional `rateLimits?: AuthRateLimitConfig` option holding the
three configured limiters (or a factory). When absent, behavior is exactly as today.

### D2 — Client key = `req.socket.remoteAddress`; no proxy-header trust

Use the TCP peer address only. `X-Forwarded-For` is trivially spoofable when the service
is directly reachable (today's deployment) and the project has no documented reverse-proxy
topology yet (ADR 005 keeps LAN-first). Spoofed headers would let an attacker bypass
limits entirely by rotating header values. If a real proxy lands later, a follow-up change
can introduce trusted-proxy config. Key format: `` `${bucket}:${remoteAddress}` ``.
Unknown/empty remote address falls back to a fixed `unknown` key (still limited, just
shared) rather than skipping the check.

### D3 — Bucket semantics: three independent limiters, failure-only for verification buckets

| Bucket | Endpoint | Counts | Default |
|---|---|---|---|
| `challenge` | `POST /api/auth/challenge` | every request | 10/min |
| `login-fail` | `POST /api/auth/login` | only responses without a session token | 5/min |
| `register-fail` | `POST /api/auth/register` | only requests rejected with 4xx (invalid/expired/reused invite, failed WebAuthn verification) | 3/min |

Successful register/logins do NOT consume failure slots (a legitimate user retrying a
flaky passkey must not be locked out). The existing class already supports this: check
`isAllowed(key)` up front; `consume(key)` only on the failure path. No changes to
`SlidingWindowRateLimiter` are required — verified against its source.

Challenge issuance counts every request (spec: "10 challenge requests / minute"), since
challenges are cheap but enumerable and gate all downstream verification.

### D4 — Env-var configuration, fail-fast validation

New optional env vars (parsed in `loadConfig`, validated alongside identity config):

- `IDENTITY_RATE_CHALLENGE_PER_MIN` (default 10)
- `IDENTITY_RATE_LOGIN_FAIL_PER_MIN` (default 5)
- `IDENTITY_RATE_REGISTER_FAIL_PER_MIN` (default 3)

Rules mirror `IDENTITY_ENABLED`/`DATABASE_URL` handling: strict positive integers; invalid
values throw `ConfigError` naming the variable before any listener opens. Window size is
not exposed as an env var in this change (1 minute is what the spec fixes; adding knobs
nobody needs is scope creep — recorded here deliberately).

### D5 — 429 response shape

`sendJson(res, 429, { error: 'rate-limited' }, { 'Retry-After': String(secs) })` where
`secs = retryAfterSeconds(key)` (min 1). Body stays generic per the delta spec; no
bucket-name leak beyond what `error: 'rate-limited'` implies. `sendJson` gains an optional
headers parameter (small, local change in `server.ts` helpers or auth-routes' local copy —
whichever the existing helper layout favors at implementation time).

### D6 — Identity-off path unchanged

Limiter objects are constructed only inside the identity-enabled startup branch
(already guarded by `IDENTITY_ENABLED=true`). When disabled, `/api/auth/*` still returns
404 from the existing gate and no limiter state exists. No new top-level behavior when
the flag is off.

## Risks / Trade-offs

- **In-memory, per-instance** → restart clears counters; multi-instance would split
  budgets. Accepted for household scale; documented explicitly (spec requirement added
  to keep docs honest).
- **Legitimate users behind one NAT IP** share buckets. At ~6 users on a LAN this is fine;
  the failure buckets only bite on repeated failures, and challenge limit 10/min is above
  normal interactive use.
- **DoS via key explosion**: remote addresses are bounded in practice on LAN; the class's
  built-in cleanup (>1000 keys) bounds memory.

## Migration Plan

None — additive enforcement behind an existing feature flag. Deploy = merge + restart.

## Open Questions

None blocking. (Trusted-proxy support is deferred by D2, not unknown.)