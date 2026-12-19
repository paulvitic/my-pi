# Tasks: mount-rate-limiter-on-auth-endpoints

## 1. Configuration

- [ ] 1.1 Add `rateChallengePerMin`, `rateLoginFailPerMin`, `rateRegisterFailPerMin` as optional fields on `LoadedConfig`/`ServiceConfig` (defaults 10/5/3 applied in `loadConfig`).
- [ ] 1.2 Extend startup validation so non-positive/non-numeric overrides of `IDENTITY_RATE_CHALLENGE_PER_MIN`, `IDENTITY_RATE_LOGIN_FAIL_PER_MIN`, `IDENTITY_RATE_REGISTER_FAIL_PER_MIN` throw a `ConfigError` naming the variable before any listener opens (mirror `validateIdentityConfig` style).
- [ ] 1.3 Unit tests for config parsing: defaults when env vars absent, accepted overrides, rejected invalid values.

## 2. Limiter mounting in auth routes

- [ ] 2.1 Extend `AuthRoutesOptions` with an optional rate-limit config (three limiters + window); construct `SlidingWindowRateLimiter` instances only inside the identity-enabled branch of `startService()`.
- [ ] 2.2 Gate every `/api/auth/*` request at the top of `AuthRouteHandler.handle()` using the peer address from `req.socket.remoteAddress` (fallback key `unknown` when absent): check `isAllowed(key)` before body parsing and respond 429 with `Retry-After` from `retryAfterSeconds(key)` (min 1) and body `{ error: 'rate-limited' }` when exhausted.
- [ ] 2.3 Failure accounting: `consume('login-fail:<ip>')` only when login does not yield a session; `consume('register-fail:<ip>')` only on 4xx rejection paths in register (invalid/expired/reused invite, failed WebAuthn verification). Challenge bucket consumes on every allowed request. Successes never consume failure slots.
- [ ] 2.4 Ensure the identity-disabled path is untouched: no limiter construction, `/api/auth/*` still 404s via the existing gate.

## 3. Tests

- [ ] 3.1 Add tests covering the delta-spec scenarios: challenge flood → 429 after the limit; failed logins throttled independently of challenges; 10 successful logins never rate-limited; invalid/absent overrides rejected at startup; 429 shape includes positive integer `Retry-After`.
- [ ] 3.2 Run the full test suite and typecheck; confirm zero regressions in existing identity wiring tests.

## 4. Documentation

- [ ] 4.1 Update `docs/quick-start.md`: remove the "not yet mounted" note in the identity scenario; document the three new env vars with defaults.
- [ ] 4.2 Update `docs/identity-service.md`: replace the "Current wiring status" paragraph with the mounted behavior; state explicitly that limits are per-instance/in-memory and reset on restart (per spec requirement).
- [ ] 4.3 Verify docs claims match implementation by re-reading both pages against the shipped code.