import { test } from 'node:test';
import assert from 'node:assert';

// Test the isSubmitLikeCommand logic (extracted for testing)
function isSubmitLikeCommand(name, params) {
  const submitPatterns = [
    /^submit/i,
    /^click.*submit/i,
    /^press.*enter/i,
    /^form\.submit/i
  ];
  
  // Check command name
  for (const pattern of submitPatterns) {
    if (pattern.test(name)) {
      return true;
    }
  }
  
  // Check for submit-related params
  if (params.action && /submit/i.test(params.action)) {
    return true;
  }
  
  return false;
}

test('isSubmitLikeCommand detects submit commands', async (t) => {
  assert.strictEqual(isSubmitLikeCommand('submit', {}), true);
  assert.strictEqual(isSubmitLikeCommand('SubmitForm', {}), true);
  assert.strictEqual(isSubmitLikeCommand('click-submit-button', {}), true);
  assert.strictEqual(isSubmitLikeCommand('press-enter', {}), true);
  assert.strictEqual(isSubmitLikeCommand('form.submit', {}), true);
});

test('isSubmitLikeCommand allows safe commands', async (t) => {
  assert.strictEqual(isSubmitLikeCommand('navigate', { url: 'https://example.com' }), false);
  assert.strictEqual(isSubmitLikeCommand('read-field', { selector: '#input' }), false);
  assert.strictEqual(isSubmitLikeCommand('write-field', { selector: '#input', value: 'test' }), false);
  assert.strictEqual(isSubmitLikeCommand('click-button', {}), false);
});

test('isSubmitLikeCommand checks params', async (t) => {
  assert.strictEqual(isSubmitLikeCommand('interact', { action: 'submit' }), true);
  assert.strictEqual(isSubmitLikeCommand('interact', { action: 'click' }), false);
  assert.strictEqual(isSubmitLikeCommand('custom', {}), false);
});

test('server refuses submit commands', async (t) => {
  const { ControlServer } = await import('../services/connection-manager/index.js');
  const server = new ControlServer({ port: 8776, pairingToken: 'test' });
  
  try {
    // Try to dispatch a submit command
    try {
      await server.dispatchCommand('submit', {});
      assert.fail('Should have thrown');
    } catch (err) {
      assert.strictEqual(err.message, 'submit-refused');
    }
    
    // Verify it was logged
    const entries = server.auditLog.getEntries({ error: 'submit-refused-server' });
    assert.ok(entries.length > 0);
  } finally {
    await server.close();
  }
});