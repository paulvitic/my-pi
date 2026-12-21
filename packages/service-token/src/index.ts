/**
 * Signed identity tokens between internal services (spec knowledge-mcp, ADR 010).
 *
 * A token is a compact JWT (HS256) naming a user as its subject and one service as its audience,
 * signed with a secret both sides share. The algorithm is pinned: no `none`, no algorithm choice
 * by the sender. The receiving service takes the user from the verified subject and from nothing else.
 */
import { jwtVerify, SignJWT, errors } from 'jose';

/** Shortest secret accepted, in bytes. */
export const MIN_SECRET_BYTES = 32;
export const DEFAULT_TTL_SECONDS = 8 * 60 * 60;
export const DEFAULT_CLOCK_TOLERANCE_SECONDS = 30;

export type TokenErrorCode = 'secret' | 'malformed' | 'signature' | 'expired' | 'audience' | 'claims';

export class TokenError extends Error {
  readonly code: TokenErrorCode;
  constructor(code: TokenErrorCode, message: string) {
    super(message);
    this.name = 'TokenError';
    this.code = code;
  }
}

export interface MintOptions {
  readonly secret: string | Uint8Array;
  /** The user the token speaks for. */
  readonly sub: string;
  /** The service the token is for. */
  readonly aud: string;
  /** Default 8 hours. */
  readonly ttlSeconds?: number;
  /** Replaces the clock (tests). */
  readonly now?: Date;
}

export interface VerifyOptions {
  readonly secret: string | Uint8Array;
  /** The service verifying: tokens addressed to another audience are refused. */
  readonly aud: string;
  /** Default 30 seconds. */
  readonly clockToleranceSeconds?: number;
  readonly now?: Date;
}

export interface VerifiedToken {
  readonly sub: string;
  readonly aud: string;
  /** Seconds since the epoch. */
  readonly iat: number;
  readonly exp: number;
}

function key(secret: string | Uint8Array): Uint8Array {
  const bytes = typeof secret === 'string' ? new TextEncoder().encode(secret) : secret;
  if (bytes.byteLength < MIN_SECRET_BYTES) throw new TokenError('secret', `the token secret must be at least ${MIN_SECRET_BYTES} bytes`);
  return bytes;
}

export async function mintToken(options: MintOptions): Promise<string> {
  if (typeof options.sub !== 'string' || options.sub === '') throw new TokenError('claims', 'a token needs a subject');
  const ttl = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  if (!Number.isFinite(ttl) || ttl <= 0) throw new TokenError('claims', 'the token lifetime must be positive');
  const issuedAt = Math.floor((options.now ?? new Date()).getTime() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(options.sub)
    .setAudience(options.aud)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + Math.floor(ttl))
    .sign(key(options.secret));
}

/** Checks signature, audience and expiry; returns the claims. Throws `TokenError` for anything else. */
export async function verifyToken(token: string, options: VerifyOptions): Promise<VerifiedToken> {
  const secret = key(options.secret);
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
      audience: options.aud,
      clockTolerance: options.clockToleranceSeconds ?? DEFAULT_CLOCK_TOLERANCE_SECONDS,
      currentDate: options.now ?? new Date(),
      requiredClaims: ['sub', 'aud', 'iat', 'exp'],
    });
    if (typeof payload.sub !== 'string' || payload.sub === '' || typeof payload.iat !== 'number' || typeof payload.exp !== 'number') {
      throw new TokenError('claims', 'the token is missing a claim');
    }
    return { sub: payload.sub, aud: options.aud, iat: payload.iat, exp: payload.exp };
  } catch (err) {
    if (err instanceof TokenError) throw err;
    if (err instanceof errors.JWTExpired) throw new TokenError('expired', 'the token has expired');
    if (err instanceof errors.JWTClaimValidationFailed) {
      throw err.claim === 'aud' ? new TokenError('audience', 'the token is for another service') : new TokenError('claims', 'the token claims are not acceptable');
    }
    if (err instanceof errors.JWSSignatureVerificationFailed || err instanceof errors.JOSEAlgNotAllowed) throw new TokenError('signature', 'the token signature is not valid');
    throw new TokenError('malformed', 'the token is not valid');
  }
}
