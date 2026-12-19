/**
 * Minimal WebAuthn browser ceremonies for the login page.
 *
 * Rather than pulling in @simplewebauthn/browser (which requires bundling and adds ~30 KB of
 * helpers we don't need), these two functions do exactly what the server-side verification expects:
 * convert base64url options to ArrayBuffers, call navigator.credentials, and serialise the result
 * back to base64url JSON that the server can verify with @simplewebauthn/server.
 */

// ------------------------------------------------------------------ base64url helpers

function b64urlToBytes(s: string): ArrayBuffer {
  const len = s.length;
  const pad = len % 4 === 0 ? '' : '='.repeat(4 - (len % 4));
  const binary = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer as ArrayBuffer;
}

function bytesToB64url(buf: ArrayBuffer): string {
  const arr = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Convert a DataView/ArrayBuffer from a credential response to base64url. */
function toB64url(data: ArrayBuffer | DataView | undefined): string {
  if (!data) return '';
  if (data instanceof DataView) return bytesToB64url(data.buffer as ArrayBuffer);
  return bytesToB64url(data);
}

// ------------------------------------------------------------------ option conversion (server → navigator)

type CredParam = { type: PublicKeyCredentialType; alg: number };
type CredDescriptor = { type: PublicKeyCredentialType; id: ArrayBuffer; transports?: AuthenticatorTransport[] };

function toCredParams(raw: unknown): CredParam[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
    .map((p) => ({ type: p['type'] as PublicKeyCredentialType, alg: p['alg'] as number }))
    .filter((p): p is CredParam => typeof p.alg === 'number');
}

function toDescriptors(raw: unknown): CredDescriptor[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.map((c: Record<string, unknown>) => ({
    type: c['type'] as PublicKeyCredentialType,
    id: b64urlToBytes(c['id'] as string),
    ...(Array.isArray(c['transports']) ? { transports: c['transports'] as AuthenticatorTransport[] } : {}),
  }));
}

/** Convert a server registration challenge into navigator.credentials.create() options. */
export function toCreateOptions(opts: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const o = opts as Record<string, unknown>;
  const user = o['user'] as Record<string, unknown>;
  const result: PublicKeyCredentialCreationOptions = {
    challenge: b64urlToBytes(o['challenge'] as string),
    rp: o['rp'] as PublicKeyCredentialRpEntity,
    user: {
      id: b64urlToBytes(user['id'] as string),
      name: user['name'] as string,
      displayName: user['displayName'] as string,
    },
    pubKeyCredParams: toCredParams(o['pubKeyCredParams']),
  };
  if (typeof o['timeout'] === 'number') result.timeout = o['timeout'];
  const exclude = toDescriptors(o['excludeCredentials']);
  if (exclude) result.excludeCredentials = exclude;
  if (o['authenticatorSelection'] !== undefined) result.authenticatorSelection = o['authenticatorSelection'] as AuthenticatorSelectionCriteria;
  if (typeof o['attestation'] === 'string') result.attestation = o['attestation'] as AttestationConveyancePreference;
  return result;
}

/** Convert a server authentication challenge into navigator.credentials.get() options. */
export function toGetOptions(opts: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  const o = opts as Record<string, unknown>;
  const result: PublicKeyCredentialRequestOptions = {
    challenge: b64urlToBytes(o['challenge'] as string),
  };
  if (typeof o['rpId'] === 'string') result.rpId = o['rpId'];
  if (typeof o['timeout'] === 'number') result.timeout = o['timeout'];
  const allow = toDescriptors(o['allowCredentials']);
  if (allow && allow.length > 0) result.allowCredentials = allow;
  if (typeof o['userVerification'] === 'string') result.userVerification = o['userVerification'] as UserVerificationRequirement;
  return result;
}

// ------------------------------------------------------------------ result serialisation (navigator → server)

interface RegistrationClientExtensionResults extends Record<string, boolean> {}

function serializeRegistration(cred: PublicKeyCredential): Record<string, unknown> {
  const resp = cred.response as AuthenticatorResponse & { attestationObject: ArrayBuffer; clientDataJSON: ArrayBuffer };
  return {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      attestationObject: toB64url(resp.attestationObject),
      clientDataJSON: toB64url(resp.clientDataJSON),
    },
    clientExtensionResults: cred.getClientExtensionResults() as unknown as RegistrationClientExtensionResults,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
  };
}

function serializeAuthentication(cred: PublicKeyCredential): Record<string, unknown> {
  const resp = cred.response as AuthenticatorResponse & {
    authenticatorData: ArrayBuffer;
    clientDataJSON: ArrayBuffer;
    signature: ArrayBuffer;
    userHandle?: ArrayBuffer;
  };
  const out: Record<string, unknown> = {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      authenticatorData: toB64url(resp.authenticatorData),
      clientDataJSON: toB64url(resp.clientDataJSON),
      signature: toB64url(resp.signature),
    },
    clientExtensionResults: cred.getClientExtensionResults() as unknown as RegistrationClientExtensionResults,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
  };
  if (resp.userHandle) {
    (out['response'] as Record<string, unknown>)['userHandle'] = toB64url(resp.userHandle);
  }
  return out;
}

// ------------------------------------------------------------------ top-level ceremonies

/** Run a passkey registration ceremony in the browser. Throws on cancellation or unsupported browser. */
export async function createPasskey(opts: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (typeof navigator === 'undefined' || !navigator.credentials) {
    throw new Error('WebAuthn is not supported in this browser');
  }
  const credential = await navigator.credentials.create({ publicKey: toCreateOptions(opts) });
  if (!credential) throw new Error('Registration was not completed');
  return serializeRegistration(credential as PublicKeyCredential);
}

/** Run a passkey assertion ceremony in the browser. Throws on cancellation or unsupported browser. */
export async function assertPasskey(opts: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (typeof navigator === 'undefined' || !navigator.credentials) {
    throw new Error('WebAuthn is not supported in this browser');
  }
  const credential = await navigator.credentials.get({ publicKey: toGetOptions(opts) });
  if (!credential) throw new Error('Authentication was not completed');
  return serializeAuthentication(credential as PublicKeyCredential);
}

/** True when the browser supports WebAuthn at all. */
export function webauthnSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined';
}