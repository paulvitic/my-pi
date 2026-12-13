# Authentication & Authorization Model

## Overview

The platform uses a **layered identity model** that separates user authentication from agent authorization, with support for external Identity Providers (IdP) integration.

## Identity Layers

### 1. User Identity (Human)

**Purpose:** Authenticate the human user interacting with the AI agent.

**Characteristics:**
- Federated identity via external IdP (Auth0, Okta, Google, etc.)
- OAuth 2.0 / OpenID Connect for authentication
- Multi-factor authentication supported by IdP
- Session managed by IdP with refresh tokens

**Data stored:**
- User ID (from IdP)
- Email and profile information
- Authentication timestamps
- Session metadata (device, IP, expiry)

**Not stored:**
- Passwords (delegated to IdP)
- Social security numbers or other PII
- Browser credentials or tokens

### 2. Agent Identity (AI Service)

**Purpose:** Identify the AI agent acting on behalf of the user.

**Characteristics:**
- Service-to-service authentication via API keys or JWT
- Scoped permissions (least privilege)
- Audit trail links agent actions to user context
- Rotatable credentials

**Data stored:**
- Agent ID and service name
- Public key for JWT verification (if using JWT)
- Permission scopes
- Creation and rotation timestamps

### 3. Browser Session Identity

**Purpose:** Maintain authenticated browser state across commands.

**Characteristics:**
- Ephemeral session tied to user's browser
- No persistent storage of credentials
- Session expires when browser closes or after timeout
- Challenge detection prevents automated bypass

**Data stored:**
- Session token (in-memory only)
- Paired extension identifier
- Connection timestamp
- Last activity timestamp

**Not stored:**
- Browser cookies or passwords
- Form data or sensitive inputs
- Session tokens beyond current connection

## Authentication Flows

### User → AI Agent Authentication

```
1. User initiates conversation with AI agent
2. Agent redirects to IdP for authentication
3. User authenticates with IdP (username/password/MFA)
4. IdP returns authorization code to agent
5. Agent exchanges code for access + refresh tokens
6. Agent validates tokens and establishes user context
7. User session active for duration of access token
```

**Token lifetime:**
- Access token: 1 hour (short-lived)
- Refresh token: 30 days (long-lived, stored securely)
- Idle timeout: 15 minutes (configurable)

### AI Agent → Service Authentication

```
1. Agent receives request requiring service access
2. Agent presents API key or JWT to target service
3. Service validates credentials and checks permissions
4. Service processes request if authorized
5. Service logs action with agent + user context
```

**Credential types:**
- **API keys:** For server-to-server communication
- **JWT:** For distributed services with public key verification
- **mTLS:** For high-security service mesh (future)

### Browser Extension Pairing

```
1. User loads browser extension
2. Extension generates pairing request with random token
3. User enters pairing code in CLI or web interface
4. Connection Manager validates and pairs extension
5. Paired session active until disconnect or timeout
```

**Pairing security:**
- One-time pairing codes (expire after 5 minutes)
- Tokens never transmitted over network
- Pairing invalidated on server restart
- Maximum one active extension per user

## Authorization Model

### Role-Based Access Control (RBAC)

**Roles:**
- `user`: Standard user with basic permissions
- `agent`: AI agent acting on behalf of users
- `admin`: Administrative access to all resources
- `service`: Service account for inter-service communication

**Permission scopes:**
- `browser:read`: Read browser state and content
- `browser:write`: Modify browser content (with approval)
- `browser:navigate`: Navigate to URLs
- `knowledge:read`: Query knowledge base
- `knowledge:write`: Add/update knowledge entries
- `session:manage`: Create/delete user sessions
- `audit:read`: View audit logs

### Permission Checks

**At Connection Manager:**
- Validate pairing token before accepting commands
- Check command permissions against agent scope
- Enforce safety controls (refuse submit-like commands)

**At Browser Extension:**
- Independent permission validation
- Client-side safety controls
- Challenge detection and user notification

**At MCP Services:**
- Validate JWT/API key on each request
- Check tool-specific permissions
- Log all tool invocations with context

## Session Management

### Session Lifecycle

1. **Creation:** User authenticates via IdP → session created
2. **Active:** Session usable for authenticated requests
3. **Refresh:** Access token expires → refresh token used
4. **Expiration:** Refresh token expires or idle timeout → session ends
5. **Revocation:** User logs out or admin revokes → session invalidated

### Session Storage

**Current (POC):**
- In-memory only (Connection Manager)
- No persistence across server restarts
- Suitable for development and testing

**Future (Production):**
- PostgreSQL for persistent session data
- Redis for session cache (high-performance lookups)
- Encrypted at rest and in transit
- Automatic cleanup of expired sessions

### Multi-Device Support

**Design considerations:**
- Single active session per user per device type
- Option to allow multiple concurrent sessions
- Device fingerprinting for security events
- Revocation propagates across all devices

## External IdP Integration

### Supported Providers

**Primary targets:**
- **Auth0:** Comprehensive features, good developer experience
- **Okta:** Enterprise-grade, strong compliance support
- **Google Workspace:** For organizations using Google apps

**Integration pattern:**
- OAuth 2.0 Authorization Code Flow with PKCE
- OpenID Connect for user information
- JWT validation using IdP's public keys
- Webhook support for user lifecycle events

### Configuration

**Required settings:**
```yaml
idp:
  issuer: https://your-tenant.auth0.com/
  client_id: ${AUTH0_CLIENT_ID}
  client_secret: ${AUTH0_CLIENT_SECRET}
  redirect_uri: https://your-app.com/callback
  scopes:
    - openid
    - profile
    - email
```

**User mapping:**
- Map IdP user ID to internal user ID
- Sync user attributes (email, name) on login
- Handle user deprovisioning via webhooks

## Security Controls

### Credential Management

**Secrets storage:**
- Never commit credentials to git
- Use environment variables or secrets manager
- Rotate API keys regularly (90 days recommended)
- Immediate rotation on suspected compromise

**Token security:**
- Short-lived access tokens (1 hour)
- Secure storage for refresh tokens (encrypted, httpOnly cookies)
- Token revocation list for immediate invalidation
- No tokens in URLs or logs

### Attack Mitigation

**CSRF protection:**
- State parameter in OAuth flow
- SameSite cookie attributes
- CORS policies restrict cross-origin requests

**Replay attack prevention:**
- Nonces in authentication flows
- Timestamp validation on JWTs
- One-time use for pairing codes

**Brute force protection:**
- Rate limiting on authentication endpoints
- Account lockout after failed attempts (IdP responsibility)
- CAPTCHA challenge after suspicious activity

### Audit and Monitoring

**Events to log:**
- Successful and failed authentications
- Permission denied events
- Session creation and termination
- Privilege escalation attempts
- Suspicious pattern detection

**Alerting triggers:**
- Multiple failed authentication attempts
- Impossible travel (login from distant locations)
- Privileged access outside normal hours
- Rapid successive permission changes

## Compliance Considerations

### Data Protection

**GDPR/CCPA compliance:**
- User data deletion on request (right to be forgotten)
- Data portability export capability
- Consent management for data processing
- Privacy policy accessible to users

**Data minimization:**
- Collect only necessary user information
- Purge expired sessions automatically
- Aggregate analytics where possible
- No unnecessary PII storage

### Audit Requirements

**Log retention:**
- Authentication logs: 1 year minimum
- Authorization logs: 1 year minimum
- Access logs: 90 days hot, 1 year cold
- Immutability: Append-only logs with tamper detection

**Regulatory alignment:**
- SOC 2 Type II compliance support
- HIPAA eligibility (with BAA if handling PHI)
- PCI DSS scope avoidance (no payment data)

## Future Enhancements

### Planned Improvements

1. **Single Sign-On (SSO):** Enterprise IdP integration for seamless login
2. **Multi-Factor Authentication:** TOTP and WebAuthn support
3. **Device Tracking:** Manage authorized devices per user
4. **Session Analytics:** Insights into usage patterns and security events
5. **Granular Permissions:** Resource-level access control beyond roles

### Research Areas

- **Zero-trust architecture:** Never trust, always verify at every layer
- **Attribute-based access control:** Dynamic permissions based on context
- **Federated learning:** Privacy-preserving model improvements
- **Homomorphic encryption:** Query encrypted data without decryption

## Related Documentation

- [Architecture Overview](architecture.md) - System design context
- [Database Strategy](database-strategy.md) - Session and user data storage
- [Browser Control POC](browser-control.md) - Current pairing implementation

---

**Note:** This model should be reviewed security teams and updated as threats evolve. Regular penetration testing and security audits are essential.