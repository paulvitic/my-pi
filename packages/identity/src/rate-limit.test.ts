import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SlidingWindowRateLimiter } from './rate-limit.ts';

test('SlidingWindowRateLimiter: allows requests under threshold', () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 5, windowMs: 60_000 });
  const key = '192.168.1.1:/api/auth/login';

  // First 5 should be allowed
  for (let i = 0; i < 5; i++) {
    assert.ok(limiter.isAllowed(key), `Request ${i + 1} should be allowed`);
    limiter.consume(key);
  }

  // 6th should be denied
  assert.ok(!limiter.isAllowed(key), '6th request should be denied');
});

test('SlidingWindowRateLimiter: remaining decreases as requests are consumed', () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 3, windowMs: 60_000 });
  const key = 'test-key';

  assert.equal(limiter.remaining(key), 3);
  limiter.consume(key);
  assert.equal(limiter.remaining(key), 2);
  limiter.consume(key);
  assert.equal(limiter.remaining(key), 1);
  limiter.consume(key);
  assert.equal(limiter.remaining(key), 0);
});

test('SlidingWindowRateLimiter: retryAfterSeconds returns positive when rate limited', async () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 1, windowMs: 100 }); // Very short window for test
  const key = 'test';

  limiter.consume(key);
  
  // Should be denied now
  assert.ok(!limiter.isAllowed(key));
  
  // retryAfter should be > 0 but <= windowMs
  const retryAfter = limiter.retryAfterSeconds(key);
  assert.ok(retryAfter >= 0 && retryAfter <= 1, `retryAfter=${retryAfter} should be between 0 and 1`);

  // Wait for window to expire
  await new Promise(resolve => setTimeout(resolve, 150));
  
  // Should be allowed again
  assert.ok(limiter.isAllowed(key));
});

test('SlidingWindowRateLimiter: different keys are independent', () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 60_000 });

  // Exhaust key A
  limiter.consume('key-a');
  limiter.consume('key-a');
  assert.ok(!limiter.isAllowed('key-a'));

  // Key B should still work
  assert.ok(limiter.isAllowed('key-b'));
  limiter.consume('key-b');
  assert.ok(limiter.isAllowed('key-b'));
});

test('SlidingWindowRateLimiter: reset clears all state', () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 1, windowMs: 60_000 });
  const key = 'test';

  limiter.consume(key);
  assert.ok(!limiter.isAllowed(key));

  limiter.reset();
  assert.ok(limiter.isAllowed(key));
  assert.equal(limiter.remaining(key), 1);
});