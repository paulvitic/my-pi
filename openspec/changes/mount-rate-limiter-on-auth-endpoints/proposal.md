# Proposal

## Why

The main `beta-access-control` spec already requires rate limiting on authentication
endpoints ("Auth endpoints are rate-limited": per-IP limits, HTTP 429 with `Retry-After`,
configurable limits) — but nothing enforces it. `SlidingWindowRateLimiter` exists in
`packages/identity` and is exported, yet no code ever instantiates it, so `/api/auth/*`
accepts unlimited requests. That is a brute-force and invite-enumeration exposure as soon
as the identity-enabled service is reachable by anything other than the operator.

## What Changes

- Mount a rate limiter on the three identity endpoints (`POST /api/auth/challenge`,
  `POST /api/auth/register`, `POST /api/auth/login`) in the agent-session server, behind
  the same `IDENTITY_ENABLED` gate as the routes themselves (no behavior change when
  identity is off).
- Enforce the spec'd defaults: 10 challenge requests/min/IP, 5 failed verification
  attempts/min/IP (failed `/api/auth/login`), 3 failed invite consumption attempts/min/IP
  (rejected `/api/auth/register`). Successes do not count against the failure buckets.
- Return HTTP 429 with a `Retry-After` header (seconds from `retryAfterSeconds()`) and a
  JSON error body when a bucket is exhausted.
- Make the limits configurable via environment variables without code changes
  (per the spec requirement); defaults match the spec numbers.
- Extend `SlidingWindowRateLimiter` only if needed to support failure-only accounting
  (consume-on-failure) — the current class already supports this via selective `consume()`.
- Update `docs/quick-start.md` and `docs/identity-service.md` to remove the "not yet
  mounted" notes and document the new env vars.

## Capabilities

### New Capabilities

(none — no new capability; this implements an existing required behavior)

### Modified Capabilities

- `beta-access-control`: add implementation-level requirements describing how the
  existing "Auth endpoints are rate-limited" requirement is enforced in the agent-session
  server (bucket semantics, failure accounting, 429 shape, env-var configuration). The
  user-facing requirement text itself is unchanged.