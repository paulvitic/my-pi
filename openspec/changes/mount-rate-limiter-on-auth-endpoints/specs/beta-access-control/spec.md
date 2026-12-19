# Spec Delta: beta-access-control

## ADDED Requirements

### Requirement: Identity endpoints are rate-limited in the running service

While identity is enabled, the agent-session service SHALL enforce per-client-IP rate
limits on the identity endpoints in addition to the existing "Auth endpoints are
rate-limited" requirement. Enforced buckets with defaults: challenge issuance at 10
requests/min/IP, failed logins at 5/min/IP, rejected registrations at 3/min/IP. When
identity is disabled the limiter SHALL NOT run and endpoint behavior SHALL be unchanged.

#### Scenario: Bucket defaults match the spec'd limits
- **WHEN** the service starts with identity enabled and no limit overrides
- **THEN** the challenge, login-failure, and registration-failure buckets allow 10, 5, and 3 requests per minute per IP respectively

#### Scenario: Challenge flood throttled
- **WHEN** more than 10 challenge requests arrive from one IP within one minute while identity is enabled
- **THEN** subsequent requests receive HTTP 429 until the window resets

#### Scenario: Failed logins throttled independently of challenges
- **WHEN** 6 failed login verifications arrive from one IP within one minute
- **THEN** the 6th request receives HTTP 429 even though the challenge bucket still has capacity

#### Scenario: Successful login does not exhaust the failure bucket
- **WHEN** an authenticated user logs in successfully 10 times within one minute from one IP
- **THEN** no request is rate-limited, because successes do not consume failure slots

#### Scenario: Identity disabled runs no limiter
- **WHEN** identity is disabled and any `/api/auth/*` request arrives
- **THEN** the request is answered 404 as before and no rate-limit state is created

### Requirement: Rate-limit responses are 429 with Retry-After

When a rate-limit bucket is exhausted, the service SHALL respond with HTTP 429, a
`Retry-After` header giving the whole seconds until the oldest request in that client's
window expires, and a JSON body identifying the rate-limit condition. The response SHALL
NOT disclose how many attempts remain or which bucket was exhausted beyond the generic
condition marker.

#### Scenario: Throttled response shape
- **WHEN** a request is rejected by a rate-limit bucket
- **THEN** the response status is 429, `Retry-After` is present with a positive integer number of seconds, and the body contains an error marker for rate limiting

#### Scenario: Retry-After decreases as the window slides
- **WHEN** two throttled requests arrive separated in time within the same window
- **THEN** the second response's `Retry-After` value is less than or equal to the first

### Requirement: Rate limits are configurable without code changes

The per-bucket limits SHALL be overridable through environment variables without editing
code or rebuilding. Overrides SHALL accept positive integers; an invalid override value
SHALL fail startup with a plain-language diagnostic rather than silently falling back to
a default, mirroring the existing identity configuration validation.

#### Scenario: Override lowers a limit
- **WHEN** the service starts with an override env var setting the challenge limit below the default
- **THEN** the challenge bucket enforces the overridden limit

#### Scenario: Invalid override blocks startup
- **WHEN** the service starts with a non-positive or non-numeric limit override
- **THEN** startup fails with an error naming the offending variable and no HTTP listener is opened

### Requirement: Rate-limit state does not leak across restarts as a security control

Rate-limit state is per-process and in-memory by design (household scale, single
instance). The service SHALL document this explicitly: restarting the service clears all
counters, so rate limiting is a throttle against sustained abuse from one process's view,
not a distributed guarantee. Documentation SHALL NOT claim otherwise.

#### Scenario: Documentation matches implementation
- **WHEN** operational documentation describes auth rate limiting
- **THEN** it states the limits are per-instance/in-memory and reset on restart, consistent with the shipped implementation