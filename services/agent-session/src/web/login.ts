/**
 * Login/register page logic for the chat-web-ui (task 4.5).
 *
 * The page has two modes:
 *   - Sign in: passkey assertion against an existing credential (no invite needed).
 *   - Register: only when a valid invite token is present in the URL (?invite=...). Requires a
 *     display name and a fresh passkey registration.
 *
 * On success the session token is stored in sessionStorage and the page reloads to the chat UI.
 * All model-free logic lives in auth.ts; this module is DOM + WebAuthn glue.
 */

import { createPasskey, assertPasskey, webauthnSupported } from './webauthn.ts';
import {
  createTokenStore,
  parseInviteToken,
  postAuthJson,
  describeAuthFailure,
  describeWebAuthnFailure,
  type AuthFetchLike,
  type TokenStore,
} from './auth.ts';

export interface LoginMountOptions {
  readonly fetch: AuthFetchLike;
  /** Storage for the session token (sessionStorage in production; tests can inject). */
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Called after a successful sign-in or registration. Defaults to reloading the page. */
  readonly onSuccess?: () => void;
}

export interface MountedLogin {
  /** True when an invite token was detected and the register form is available. */
  readonly hasInvite: boolean;
  stop(): void;
}

function byId<T extends HTMLElement>(doc: Document, id: string): T {
  const el = doc.getElementById(id);
  if (!el) throw new Error(`login page is missing #${id}`);
  return el as T;
}

export function mountLogin(doc: Document, options: LoginMountOptions): MountedLogin {
  const doFetch = options.fetch;
  const tokenStore: TokenStore = createTokenStore(options.storage);
  const onSuccess = options.onSuccess ?? (() => doc.location.reload());

  // If a token is already in sessionStorage, skip straight to the chat UI.
  if (tokenStore.get()) {
    onSuccess();
    return { hasInvite: false, stop: () => {} };
  }

  const inviteToken = parseInviteToken(doc.location.search);

  const errorEl = byId<HTMLElement>(doc, 'auth-error');
  const noticeEl = byId<HTMLElement>(doc, 'auth-notice');
  const signinForm = byId<HTMLFormElement>(doc, 'signin-form');
  const signinBtn = byId<HTMLButtonElement>(doc, 'signin-btn');
  const registerSection = byId<HTMLElement>(doc, 'register-section');
  const registerForm = byId<HTMLFormElement>(doc, 'register-form');
  const registerBtn = byId<HTMLButtonElement>(doc, 'register-btn');
  const nameInput = byId<HTMLInputElement>(doc, 'display-name');

  let closed = false;

  function setText(el: HTMLElement, text: string | null): void {
    if (text === null) {
      el.hidden = true;
      el.textContent = '';
    } else {
      el.hidden = false;
      if (el.textContent !== text) el.textContent = text;
    }
  }

  function showError(message: string | null): void {
    setText(errorEl, message);
    if (message !== null) setText(noticeEl, null);
  }

  function setBusy(busy: boolean): void {
    signinBtn.disabled = busy;
    registerBtn.disabled = busy;
    nameInput.disabled = busy;
  }

  function finish(token: string, _user: unknown): void {
    tokenStore.set(token);
    onSuccess();
  }

  // ---- Sign in ------------------------------------------------------------------

  async function doSignIn(): Promise<void> {
    showError(null);
    setBusy(true);
    try {
      const challengeRes = await postAuthJson(doFetch, '/api/auth/challenge', { mode: 'authenticate' });
      if (!challengeRes.ok || !challengeRes.body) {
        showError(describeAuthFailure(challengeRes.status, str(challengeRes.body, 'error')));
        return;
      }
      const { options: serverOpts, challengeId } = challengeRes.body as {
        options?: Record<string, unknown>;
        challengeId?: string;
      };
      if (!serverOpts || !challengeId) {
        showError('The assistant returned an unexpected sign-in challenge. Please reload and try again.');
        return;
      }

      let assertion: Record<string, unknown>;
      try {
        assertion = await assertPasskey(serverOpts);
      } catch (err) {
        showError(describeWebAuthnFailure(err));
        return;
      }

      const loginRes = await postAuthJson(doFetch, '/api/auth/login', { challengeId, response: assertion });
      if (!loginRes.ok || !loginRes.body) {
        showError(describeAuthFailure(loginRes.status, str(loginRes.body, 'error')));
        return;
      }
      const { token, user } = loginRes.body as { token?: string; user?: unknown };
      if (typeof token !== 'string' || !token) {
        showError('The assistant did not return a session. Please try again.');
        return;
      }
      finish(token, user);
    } finally {
      if (!closed) setBusy(false);
    }
  }

  // ---- Register -----------------------------------------------------------------

  async function doRegister(): Promise<void> {
    showError(null);
    const displayName = nameInput.value.trim();
    if (!displayName) {
      showError('Please enter a display name.');
      return;
    }
    if (!inviteToken) {
      showError('Registration requires an invite link.');
      return;
    }
    setBusy(true);
    try {
      const challengeRes = await postAuthJson(doFetch, '/api/auth/challenge', { mode: 'register' });
      if (!challengeRes.ok || !challengeRes.body) {
        showError(describeAuthFailure(challengeRes.status, str(challengeRes.body, 'error')));
        return;
      }
      const { options: serverOpts, challengeId } = challengeRes.body as {
        options?: Record<string, unknown>;
        challengeId?: string;
      };
      if (!serverOpts || !challengeId) {
        showError('The assistant returned an unexpected registration challenge. Please reload and try again.');
        return;
      }

      let attestation: Record<string, unknown>;
      try {
        attestation = await createPasskey(serverOpts);
      } catch (err) {
        showError(describeWebAuthnFailure(err));
        return;
      }

      const registerRes = await postAuthJson(doFetch, '/api/auth/register', {
        challengeId,
        inviteToken,
        displayName,
        response: attestation,
      });
      if (!registerRes.ok || !registerRes.body) {
        showError(describeAuthFailure(registerRes.status, str(registerRes.body, 'error')));
        return;
      }
      const { token, user } = registerRes.body as { token?: string; user?: unknown };
      if (typeof token !== 'string' || !token) {
        showError('The assistant did not return a session. Please try again.');
        return;
      }
      finish(token, user);
    } finally {
      if (!closed) setBusy(false);
    }
  }

  signinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (signinBtn.disabled) return;
    void doSignIn();
  });

  registerForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (registerBtn.disabled) return;
    void doRegister();
  });

  // Show the register section only when an invite is present and WebAuthn is available.
  if (inviteToken && webauthnSupported()) {
    registerSection.hidden = false;
  } else if (!webauthnSupported()) {
    setText(noticeEl, 'This browser does not support passkeys. Please use a recent Chrome, Safari, or Firefox.');
  }

  return {
    hasInvite: inviteToken !== null,
    stop: () => { closed = true; },
  };
}

function str(body: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = body?.[key];
  return typeof v === 'string' ? v : undefined;
}

// In a browser on the login page, start it. Under Node (tests) nothing runs.
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  mountLogin(document, { fetch: window.fetch.bind(window) });
}