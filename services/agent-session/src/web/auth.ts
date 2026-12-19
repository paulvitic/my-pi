/**
 * Pure auth-page logic: no DOM, no network beyond an injected fetch. Runs in the browser and,
 * for tests, directly under Node.
 *
 * The session token lives in sessionStorage (never localStorage): it dies with the tab, which is
 * the right lifetime for a shared household machine.
 */

// ------------------------------------------------------------------ server option shapes
// These mirror what the service's /api/auth/challenge returns. They are structurally typed here
// because the page cannot import server code; chat-core.ts has the same arrangement for events.

export interface ServerRegistrationOptions {
  readonly challenge: string;
  readonly rp: { readonly name: string; readonly id?: string };
  readonly user: { readonly id: string; readonly name: string; readonly displayName: string };
  readonly pubKeyCredParams: ReadonlyArray<{ readonly type: string; readonly alg: number }>;
  readonly timeout?: number;
  readonly excludeCredentials?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly authenticatorSelection?: Readonly<Record<string, unknown>>;
  readonly attestation?: string;
}

export interface ServerAuthenticationOptions {
  readonly challenge: string;
  readonly rpId?: string;
  readonly timeout?: number;
  readonly allowCredentials?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly userVerification?: string;
}

// ------------------------------------------------------------------ token storage (sessionStorage)

const TOKEN_KEY = 'my-pi.session-token';

export interface TokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

/** sessionStorage-backed token store. Falls back to an in-memory store when unavailable. */
export function createTokenStore(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined): TokenStore {
  if (!storage) {
    let token: string | null = null;
    return {
      get: () => token,
      set: (t) => { token = t; },
      clear: () => { token = null; },
    };
  }
  return {
    get: () => storage.getItem(TOKEN_KEY),
    set: (t) => storage.setItem(TOKEN_KEY, t),
    clear: () => storage.removeItem(TOKEN_KEY),
  };
}

/** The Authorization header value for a token, or undefined when there is none. */
export const authHeader = (token: string | null): Record<string, string> | undefined =>
  token ? { Authorization: `Bearer ${token}` } : undefined;

// ------------------------------------------------------------------ option conversion for the browser API

/** Convert the server's registration options into what navigator.credentials.create() needs. */
export function toBrowserRegistrationOptions(opts: ServerRegistrationOptions): Record<string, unknown> {
  return {
    publicKey: {
      challenge: opts.challenge,
      rp: opts.rp,
      user: opts.user,
      pubKeyCredParams: opts.pubKeyCredParams,
      ...(opts.timeout !== undefined ? { timeout: opts.timeout } : {}),
      ...(opts.excludeCredentials !== undefined ? { excludeCredentials: opts.excludeCredentials } : {}),
      ...(opts.authenticatorSelection !== undefined ? { authenticatorSelection: opts.authenticatorSelection } : {}),
      ...(opts.attestation !== undefined ? { attestation: opts.attestation } : {}),
    },
  };
}

/** Convert the server's authentication options into what navigator.credentials.get() needs. */
export function toBrowserAuthenticationOptions(opts: ServerAuthenticationOptions): Record<string, unknown> {
  return {
    publicKey: {
      challenge: opts.challenge,
      ...(opts.rpId !== undefined ? { rpId: opts.rpId } : {}),
      ...(opts.timeout !== undefined ? { timeout: opts.timeout } : {}),
      ...(opts.allowCredentials !== undefined ? { allowCredentials: opts.allowCredentials } : {}),
      ...(opts.userVerification !== undefined ? { userVerification: opts.userVerification } : {}),
    },
  };
}

// ------------------------------------------------------------------ invite link parsing

/**
 * Extract an invite token from a URL query string (e.g. "?invite=abc"). Returns null when absent
 * or malformed; the caller decides whether an invalid token is worth showing.
 */
export function parseInviteToken(search: string): string | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const token = params.get('invite');
  return token !== null && token.length > 0 ? token : null;
}

// ------------------------------------------------------------------ error messages

/** Plain-language text for a failed auth request, keyed by the server's error code. */
export function describeAuthFailure(status: number | undefined, errorCode?: string): string {
  switch (status) {
    case 401:
      return 'That passkey was not accepted. Please try signing in again.';
    case 429:
      return 'Too many attempts. Please wait a moment before trying again.';
    case 400:
      switch (errorCode) {
        case 'invalid-invite':
          return 'That invite link is not valid. Ask the owner to mint a new one.';
        case 'expired-invite':
        case 'gone':
          return 'That invite link has expired. Ask the owner to mint a new one.';
        case 'consumed-invite':
          return 'That invite has already been used.';
        case 'display-name-too-long':
          return 'That display name is too long. Please use a shorter name.';
        case 'registration-failed':
          return 'The passkey could not be registered on this device. Please try again.';
        default:
          return 'Something went wrong. Please check your details and try again.';
      }
    case 500:
      return 'The assistant hit an internal error. Please try again in a moment.';
    case undefined:
      return 'Could not reach the assistant. Check that the service is running.';
    default:
      return 'Something went wrong while signing in. Please try again.';
  }
}

/** Plain-language text for a WebAuthn ceremony failure (browser-side). */
export function describeWebAuthnFailure(err: unknown): string {
  if (err instanceof Error) {
    // SimpleWebAuthn errors carry useful names; map the common ones to plain language.
    const msg = err.message ?? '';
    if (/not allowed|denied/i.test(msg)) return 'The passkey prompt was cancelled or denied.';
    if (/no available authenticator|not supported/i.test(msg)) return 'This browser or device does not support passkeys.';
    if (/timed? ?out/i.test(msg)) return 'The passkey prompt timed out. Please try again.';
    return `Passkey sign-in failed: ${msg}`;
  }
  return 'Passkey sign-in failed. Please try again.';
}

// ------------------------------------------------------------------ fetch wrapper types

export interface AuthFetchLike {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>;
}

/** Result of a POST to an auth endpoint. `status` is undefined when the request never reached the server. */
export interface AuthPostResult {
  readonly status: number | undefined;
  readonly ok: boolean;
  readonly body: Record<string, unknown> | undefined;
}

/** POST JSON to an auth endpoint with the given fetch; never throws (network errors map to status undefined). */
export async function postAuthJson(doFetch: AuthFetchLike, path: string, body: Record<string, unknown>): Promise<AuthPostResult> {
  let res: Response;
  try {
    res = await doFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { status: undefined, ok: false, body: undefined };
  }
  let parsed: Record<string, unknown> | undefined;
  try {
    parsed = (await res.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON body; treat as opaque.
  }
  return { status: res.status, ok: res.ok, body: parsed };
}