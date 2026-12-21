import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DEFAULT_TTL_SECONDS, mintToken, TokenError, verifyToken } from '../packages/service-token/src/index.ts';

const secret = 'a'.repeat(32);
const other = 'b'.repeat(32);
const now = new Date('2026-01-01T12:00:00Z');
const mint = (extra: Record<string, unknown> = {}) => mintToken({ secret, sub: 'user-a', aud: 'knowledge', now, ...extra });
const verify = (token: string, extra: Record<string, unknown> = {}) => verifyToken(token, { secret, aud: 'knowledge', now, ...extra });
const refused = (code: string) => (e: unknown): boolean => e instanceof TokenError && e.code === code;
const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('service token', () => {
  test('a valid token carries the user, audience and lifetime', async () => {
    const claims = await verify(await mint());
    assert.equal(claims.sub, 'user-a');
    assert.equal(claims.aud, 'knowledge');
    assert.equal(claims.exp - claims.iat, DEFAULT_TTL_SECONDS);
  });

  test('a wrong signature is refused', async () => {
    await assert.rejects(verify(await mint(), { secret: other }), refused('signature'));
    const [h, p] = (await mint()).split('.');
    await assert.rejects(verify(`${h}.${p}.AAAA`), refused('signature'));
  });

  test('a changed subject is refused (the signature no longer matches)', async () => {
    const [h, , s] = (await mint()).split('.');
    const forged = b64({ sub: 'user-b', aud: 'knowledge', iat: 1, exp: 9999999999 });
    await assert.rejects(verify(`${h}.${forged}.${s}`), refused('signature'));
  });

  test('an expired token is refused, with 30 seconds of clock skew allowed', async () => {
    const token = await mint({ ttlSeconds: 60 });
    await assert.doesNotReject(verify(token, { now: new Date(now.getTime() + 60_000 + 29_000) }));
    await assert.rejects(verify(token, { now: new Date(now.getTime() + 60_000 + 31_000) }), refused('expired'));
  });

  test('a token for another audience is refused', async () => {
    await assert.rejects(verify(await mint({ aud: 'browser-control' })), refused('audience'));
  });

  test('alg none and other algorithms are refused', async () => {
    const claims = { sub: 'user-a', aud: 'knowledge', iat: 1767268800, exp: 1767268800 + 3600 };
    await assert.rejects(verify(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`), TokenError);
    const h = b64({ alg: 'HS512', typ: 'JWT' });
    const sig = createHmac('sha512', secret).update(`${h}.${b64(claims)}`).digest('base64url');
    await assert.rejects(verify(`${h}.${b64(claims)}.${sig}`), refused('signature'));
  });

  test('garbage and missing claims are refused', async () => {
    for (const bad of ['', 'abc', 'a.b.c', '....']) await assert.rejects(verify(bad), TokenError, bad);
    const h = b64({ alg: 'HS256', typ: 'JWT' });
    const noSub = b64({ aud: 'knowledge', iat: 1767268800, exp: 1767268800 + 3600 });
    const sig = createHmac('sha256', secret).update(`${h}.${noSub}`).digest('base64url');
    await assert.rejects(verify(`${h}.${noSub}.${sig}`), TokenError);
  });

  test('a secret shorter than 32 bytes is refused on both sides', async () => {
    await assert.rejects(mintToken({ secret: 'short', sub: 'u', aud: 'knowledge' }), refused('secret'));
    await assert.rejects(verifyToken('x.y.z', { secret: 'short', aud: 'knowledge' }), refused('secret'));
  });

  test('a token needs a subject and a positive lifetime', async () => {
    await assert.rejects(mint({ sub: '' }), refused('claims'));
    await assert.rejects(mint({ ttlSeconds: 0 }), refused('claims'));
  });
});
