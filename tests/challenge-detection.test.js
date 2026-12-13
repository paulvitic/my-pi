import { test } from 'node:test';
import assert from 'node:assert';

// Mock the challenge detection logic for testing
function detectChallengeInHtml(html) {
  const captchaPatterns = [
    /class="[^"]*captcha[^"]*"/i,
    /id="[^"]*captcha[^"]*"/i,
    /class="[^"]*recaptcha[^"]*"/i,
    /id="[^"]*recaptcha[^"]*"/i,
    /iframe[^>]*src="[^"]*recaptcha/i,
    /iframe[^>]*src="[^"]*hcaptcha/i
  ];
  
  for (const pattern of captchaPatterns) {
    if (pattern.test(html)) {
      return { detected: true, type: 'captcha' };
    }
  }
  
  // Look for OTP indicators
  const otpPatterns = [
    /type="tel"/i,
    /name="[^"]*otp[^"]*"/i,
    /id="[^"]*otp[^"]*"/i,
    /placeholder="[^"]*code[^"]*"/i
  ];
  
  for (const pattern of otpPatterns) {
    if (pattern.test(html)) {
      return { detected: true, type: 'otp' };
    }
  }
  
  return { detected: false };
}

test('challenge detection identifies CAPTCHA', async (t) => {
  const html1 = '<div class="captcha-container">Please verify</div>';
  const html2 = '<iframe src="https://www.google.com/recaptcha/api.js"></iframe>';
  
  assert.strictEqual(detectChallengeInHtml(html1).detected, true);
  assert.strictEqual(detectChallengeInHtml(html1).type, 'captcha');
  assert.strictEqual(detectChallengeInHtml(html2).detected, true);
  assert.strictEqual(detectChallengeInHtml(html2).type, 'captcha');
});

test('challenge detection identifies OTP fields', async (t) => {
  const html1 = '<input type="tel" name="phone-code">';
  const html2 = '<input name="otp-input" placeholder="Enter code">';
  
  assert.strictEqual(detectChallengeInHtml(html1).detected, true);
  assert.strictEqual(detectChallengeInHtml(html1).type, 'otp');
  assert.strictEqual(detectChallengeInHtml(html2).detected, true);
  assert.strictEqual(detectChallengeInHtml(html2).type, 'otp');
});

test('challenge detection allows normal pages', async (t) => {
  const html1 = '<form><input type="text" name="username"><button>Submit</button></form>';
  const html2 = '<div><h1>Welcome</h1><p>Normal content</p></div>';
  
  assert.strictEqual(detectChallengeInHtml(html1).detected, false);
  assert.strictEqual(detectChallengeInHtml(html2).detected, false);
});