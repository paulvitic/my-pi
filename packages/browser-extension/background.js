/**
 * Chrome extension background service worker.
 * Manages WebSocket connection to control server and executes commands.
 * Connection is initiated manually via popup; no auto-connect on install/startup.
 */

const SERVER_URL = 'ws://127.0.0.1:8765';
const RECONNECT_DELAY_MS = 3000;
const PROPOSAL_TIMEOUT_MS = 60000; // proposals expire after 60s without a decision

// read-page caps (mirrors READ_PAGE_LIMITS in packages/types/messages.js; the
// service worker is a classic script and cannot import the shared module).
const READ_PAGE_LIMITS = { maxTextChars: 20000, maxElements: 300 };

// Actions that mutate the page (mirrors MUTATION_ACTIONS in packages/types).
// They run only after the user accepts a proposal; never as direct commands.
const MUTATION_ACTIONS = ['write-field', 'select-option', 'set-checkbox', 'click', 'submit'];

// --- Site access policy (add-navigation-origin-policy) ---------------------
//
// An address the agent supplies is opened only if its site is the site the
// bridged tab is on right now, or a site the user allowed during this session.
// A "site" is an exact origin: scheme + host + port. Everything lives in this
// process's memory: nothing is persisted, and nothing arrives from the server
// can change it. Only the popup (the user) or an accepted navigate proposal
// adds a site.

const MAX_SITE_REQUESTS = 5;
// How long a navigate command is held open while the user decides about a new
// site (like a proposal). It must stay below the caller's own time limit: the
// MCP navigate tool allows 75 s.
const SITE_DECISION_WAIT_MS = 60000;
let allowedOrigins = new Set(); // origins the user allowed for this session
let siteRequests = []; // origins the agent asked to open and was refused, oldest first

/**
 * Parse an address the agent supplied. Returns { origin, url } for an http(s)
 * address, or { error: 'invalid-url' | 'unsupported-scheme', scheme? }.
 * `url` is the normalised address; navigation uses exactly what was checked.
 */
function parseWebUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return { error: 'invalid-url' };
  let u;
  try {
    u = new URL(raw.trim());
  } catch (err) {
    return { error: 'invalid-url' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { error: 'unsupported-scheme', scheme: u.protocol };
  }
  return { origin: u.origin, url: u.href };
}

/** Origin of the page a tab is showing now, or null for blank/internal pages. */
function currentOriginOf(tab) {
  const parsed = parseWebUrl(tab && (tab.url || tab.pendingUrl));
  return parsed.error ? null : parsed.origin;
}

/**
 * The rule: allowed when the target's origin is the tab's current origin or one
 * the user has allowed this session. Returns { allowed, origin } or
 * { allowed: false, error, origin?, scheme? }.
 */
function checkNavigation(rawUrl, tab) {
  const parsed = parseWebUrl(rawUrl);
  if (parsed.error) return { allowed: false, error: parsed.error, scheme: parsed.scheme };
  if (parsed.origin === currentOriginOf(tab) || allowedOrigins.has(parsed.origin)) {
    return { allowed: true, origin: parsed.origin, url: parsed.url };
  }
  return { allowed: false, error: 'origin-not-allowed', origin: parsed.origin };
}

// A request notification carries the same two choices as the popup. Its id names the
// origin, and a button press is honoured only for a request that is still pending.
const SITE_NOTIFICATION_PREFIX = 'site-request:';
const siteNotificationId = (origin) => SITE_NOTIFICATION_PREFIX + origin;

function clearSiteNotification(origin) {
  try {
    chrome.notifications.clear?.(siteNotificationId(origin));
  } catch (err) {
    // Nothing to clear.
  }
}

// Navigate commands waiting for the user's decision, by origin.
const siteWaiters = new Map(); // origin -> Set of { settle(decision) }

/** Resolves with 'allowed' | 'dismissed' | 'ended' | 'timeout'. */
function waitForSiteDecision(origin) {
  return new Promise((resolve) => {
    const waiter = { settle: null };
    const timer = setTimeout(() => waiter.settle('timeout'), SITE_DECISION_WAIT_MS);
    waiter.settle = (decision) => {
      clearTimeout(timer);
      const set = siteWaiters.get(origin);
      if (set) {
        set.delete(waiter);
        if (set.size === 0) siteWaiters.delete(origin);
      }
      resolve(decision);
    };
    if (!siteWaiters.has(origin)) siteWaiters.set(origin, new Set());
    siteWaiters.get(origin).add(waiter);
  });
}

function settleSiteWaiters(origin, decision) {
  const set = siteWaiters.get(origin);
  if (!set) return;
  for (const waiter of [...set]) waiter.settle(decision);
}

/** Remember that the agent asked for a site. Returns true when it is a new request. */
function recordSiteRequest(origin) {
  const i = siteRequests.indexOf(origin);
  const isNew = i === -1;
  if (!isNew) siteRequests.splice(i, 1); // move to the end
  siteRequests.push(origin);
  while (siteRequests.length > MAX_SITE_REQUESTS) {
    // A request that falls off the list can no longer be decided: end its waiters.
    const dropped = siteRequests.shift();
    clearSiteNotification(dropped);
    settleSiteWaiters(dropped, 'ended');
  }
  return isNew;
}

/** The user allowed a site that was requested. Origins never requested are ignored. */
function allowSiteRequest(origin) {
  const i = siteRequests.indexOf(origin);
  if (i === -1) return false;
  siteRequests.splice(i, 1);
  allowedOrigins.add(origin);
  clearSiteNotification(origin);
  settleSiteWaiters(origin, 'allowed');
  return true;
}

/** The user dismissed a request without allowing it. */
function dismissSiteRequest(origin) {
  const i = siteRequests.indexOf(origin);
  if (i === -1) return false;
  siteRequests.splice(i, 1);
  clearSiteNotification(origin);
  settleSiteWaiters(origin, 'dismissed');
  return true;
}

/** End of a session boundary (disconnect, different tab, tab closed): forget everything. */
function resetSiteAccess() {
  for (const origin of siteRequests) clearSiteNotification(origin);
  allowedOrigins = new Set();
  siteRequests = [];
  for (const origin of [...siteWaiters.keys()]) settleSiteWaiters(origin, 'ended');
}

/** True for messages from this extension's own pages (the popup), never from a tab. */
function isOwnExtensionPage(sender) {
  return Boolean(sender) && sender.id === chrome.runtime.id && !sender.tab;
}

let ws = null;
let reconnectTimer = null;
let paired = false;
let userDisconnected = false;
let pendingCode = null; // code entered by user, awaiting pairing
let connectResolve = null; // resolver for pending connect() call from popup
let bridgedTabId = null; // tab explicitly selected by user for command execution
// Pending action proposal awaiting user decision in the popup:
// { id, name, params, description, expiresAt } or null when none pending.
let pendingProposal = null;
// Summary of the most recent read-page result ({ tabId, url, elements }).
// Used only to describe proposal targets to the user in the popup; execution
// resolves elements from the in-page snapshot, never from this copy.
let lastSnapshot = null;

/**
 * Connect to the control server using the provided pairing code.
 * Returns a promise that resolves with { success, error? }.
 */
function connect(code) {
  return new Promise((resolve) => {
    console.log('[Extension] Connecting to control server...');
    userDisconnected = false;
    pendingCode = code;
    connectResolve = resolve;

    ws = new WebSocket(SERVER_URL);

    ws.onopen = () => {
      console.log('[Extension] Connected to server');
      // Initiate pairing with user-entered code
      ws.send(JSON.stringify({ type: 'pair', token: code }));
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        handleMessage(message);
      } catch (err) {
        console.error('[Extension] Invalid message from server:', err);
      }
    };

    ws.onclose = () => {
      console.log('[Extension] Disconnected from server');
      paired = false;
      ws = null;

      if (!userDisconnected) {
        scheduleReconnect();
      } else {
        // Notify popup we're disconnected
        chrome.runtime.sendMessage({ type: 'status', connected: false, paired: false }).catch(() => {});
      }
    };

    ws.onerror = (error) => {
      console.error('[Extension] WebSocket error:', error);
    };
  });
}

/**
 * Disconnect from the control server (user-initiated).
 */
function disconnect() {
  console.log('[Extension] User-initiated disconnect');
  userDisconnected = true;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (ws) {
    ws.close(1000, 'User disconnected');
    ws = null;
  }

  paired = false;
  pendingCode = null;
  resetSiteAccess(); // the session is over: nothing stays allowed

  chrome.runtime.sendMessage({ type: 'status', connected: false, paired: false }).catch(() => {});
}

/**
 * Schedule a reconnection attempt using the last entered code.
 * Only schedules if the user hasn't explicitly disconnected.
 */
function scheduleReconnect() {
  if (userDisconnected || !pendingCode) return;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
  }

  reconnectTimer = setTimeout(() => {
    if (!userDisconnected && pendingCode) {
      console.log('[Extension] Attempting to reconnect...');
      connect(pendingCode);
    }
  }, RECONNECT_DELAY_MS);
}

/**
 * Handle incoming messages from the server.
 */
function handleMessage(message) {
  switch (message.type) {
    case 'pair-ack':
      if (message.success) {
        paired = true;
        console.log('[Extension] Paired with server successfully');
        // Resolve the connect promise
        if (connectResolve) {
          connectResolve({ success: true });
          connectResolve = null;
        }
        chrome.runtime.sendMessage({ type: 'status', connected: true, paired: true }).catch(() => {});
      } else {
        console.error('[Extension] Pairing failed:', message.reason);
        // Resolve with failure
        if (connectResolve) {
          connectResolve({ success: false, error: message.reason });
          connectResolve = null;
        }
        // Close connection since pairing failed
        if (ws) {
          ws.close();
          ws = null;
        }
        chrome.runtime.sendMessage({ type: 'status', connected: false, paired: false }).catch(() => {});
      }
      break;

    case 'command':
      handleCommand(message);
      break;

    case 'propose':
      handlePropose(message);
      break;

    default:
      console.warn('[Extension] Unknown message type:', message.type);
  }
}

/**
 * Handle an incoming `propose` message (server -> extension).
 *
 * Stores the proposal as pending (single-proposal constraint: a second
 * proposal arriving while one is pending is refused with a busy failure
 * result) and starts a 60s expiry timer. The popup renders the approval
 * panel from get-status while this state is set; on accept/reject/timeout
 * the result flows back to the server via sendResult().
 */
function handlePropose(message) {
  if (!paired) {
    console.error('[Extension] Received proposal while unpaired');
    return;
  }

  // Single-pending-proposal guard: refuse a new proposal while one awaits decision
  if (pendingProposal !== null) {
    console.warn('[Extension] Proposal received while another is pending — sending busy');
    sendResult(message.id, 'failure', { error: 'busy' });
    return;
  }

  const expiresAt = Date.now() + PROPOSAL_TIMEOUT_MS;
  const params = message.params || {};
  pendingProposal = {
    id: message.id,
    name: message.name,
    params,
    description: message.description || '',
    // Extension-derived description of what will happen, shown beside the
    // agent-supplied description so the user does not have to trust it alone.
    summary: describeProposal(message.name, params),
    expiresAt
  };

  console.log('[Extension] Proposal pending:', message.name, '-', message.description);

  // Expiry timer: cancel the proposal and notify the server it timed out.
  pendingProposal.timer = setTimeout(() => {
    if (pendingProposal && pendingProposal.id === message.id) {
      console.warn('[Extension] Proposal expired without decision:', message.id);
      pendingProposal = null;
      sendResult(message.id, 'failure', { error: 'proposal-timeout' });
    }
  }, PROPOSAL_TIMEOUT_MS);

  // Let the popup know a decision is needed (popup also polls get-status)
  chrome.runtime.sendMessage({ type: 'proposal-pending', ...publicProposalState(pendingProposal) }).catch(() => {});
}

/**
 * Public (serializable) view of the pending proposal for the popup.
 */
function publicProposalState(proposal) {
  if (!proposal) return null;
  return {
    id: proposal.id,
    name: proposal.name,
    params: proposal.params,
    description: proposal.description,
    summary: proposal.summary || [],
    expiresAt: proposal.expiresAt
  };
}

/**
 * Resolve a proposal's target (element index or selector) to a short human
 * label using the last read-page summary. Only for display.
 */
function describeTarget(params) {
  if (params.index !== undefined && params.index !== null) {
    const snap = lastSnapshot;
    const el = snap && snap.tabId === bridgedTabId
      ? snap.elements.find((e) => e.index === Number(params.index))
      : null;
    if (!el) {
      return { text: `element #${params.index} (details unavailable \u2014 page was not read in this tab)`, el: null };
    }
    const kind = el.type ? `${el.tag}, ${el.type}` : el.tag;
    return { text: `${el.name || '(unnamed)'} (${kind})`, el };
  }
  if (params.selector) return { text: `selector ${params.selector}`, el: null };
  return { text: '(no explicit target)', el: null };
}

/**
 * Build the lines the popup shows for a proposal: target element and the
 * value/option/destination that will be applied. Values are shown in full;
 * password targets are masked since the popup is not a secure surface.
 */
function describeProposal(name, params) {
  const { text: target, el } = describeTarget(params);
  const masked = el && el.redacted;
  const shown = (v) => (masked ? `(hidden, ${String(v).length} characters)` : JSON.stringify(String(v)));
  switch (name) {
    case 'write-field':
      return [`Enter ${shown(params.value)} into: ${target}`];
    case 'select-option':
      return [`Choose ${JSON.stringify(String(params.value))} in: ${target}`];
    case 'set-checkbox':
      return [`Set ${target} to ${params.checked === false ? 'unchecked' : 'checked'}`];
    case 'click': {
      const lines = [`Click: ${target}`];
      if (el && el.href) lines.push(`Link destination: ${el.href}`);
      return lines;
    }
    case 'submit':
      return [params.index !== undefined || params.selector ? `Submit via: ${target}` : 'Submit the only form on the page'];
    case 'navigate':
      return [`Navigate to: ${params.url}`];
    default:
      return [];
  }
}

/**
 * Execute an accepted proposal against the bridged tab, mirroring the
 * command execution path (safety checks + unknown-command handling), then
 * send the execution result back to the server under the proposal id.
 *
 * Called by the popup when the user clicks Accept.
 */
async function executeApprovedProposal() {
  const proposal = pendingProposal;
  if (!proposal) {
    return { success: false, error: 'no-pending-proposal' };
  }

  // Clear pending state + timer before executing so the proposal cannot
  // double-fire (e.g. expiry racing the user's decision).
  clearTimeout(proposal.timer);
  pendingProposal = null;

  console.log('[Extension] Proposal accepted, executing:', proposal.name, proposal.params);

  try {
    let tab;
    try {
      tab = await chrome.tabs.get(bridgedTabId);
    } catch (err) {
      // Bridged tab was closed or otherwise no longer exists
      console.error('[Extension] Bridged tab no longer available for approved action:', err);
      bridgedTabId = null;
      sendResult(proposal.id, 'failure', {
        error: 'no-target-tab',
        message: 'Bridged tab is no longer open. Ask the user to open the extension popup and select a new tab.'
      });
      return { success: true };
    }

    let result;
    switch (proposal.name) {
      case 'navigate':
        // The user accepted this exact navigation: it proceeds (web addresses only).
        result = await executeNavigate(tab, proposal.params, { userApproved: true });
        break;
      case 'read-field':
        result = await executeReadField(tab, proposal.params);
        break;
      case 'write-field':
      case 'select-option':
      case 'set-checkbox':
      case 'click':
      case 'submit':
        result = await executeMutation(tab, proposal.name, proposal.params);
        break;
      default:
        sendResult(proposal.id, 'failure', { error: 'unknown-command' });
        return { success: true };
    }

    sendResult(proposal.id, result.outcome, result.data);
    return { success: true };
  } catch (err) {
    console.error('[Extension] Approved action execution failed:', err);
    sendResult(proposal.id, 'failure', { error: 'execution-error', message: err.message });
    return { success: true };
  }
}

/**
 * Record an explicit user rejection of the pending proposal.
 * Sends outcome 'rejected' — no execution happens. Called by the popup
 * when the user clicks Reject.
 */
function rejectPendingProposal() {
  const proposal = pendingProposal;
  if (!proposal) {
    return { success: false, error: 'no-pending-proposal' };
  }

  clearTimeout(proposal.timer);
  pendingProposal = null;

  console.log('[Extension] Proposal rejected by user:', proposal.id);
  sendResult(proposal.id, 'rejected');
  return { success: true };
}

/**
 * Check if a command is submit-like and should be refused.
 */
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

/**
 * Execute a command in the user-selected bridged tab.
 */
async function handleCommand(command) {
  if (!paired) {
    console.error('[Extension] Received command while unpaired');
    ws.send(JSON.stringify({
      type: 'result',
      id: command.id,
      outcome: 'failure',
      error: 'not-paired'
    }));
    return;
  }

  console.log('[Extension] Executing command:', command.name, command.params);

  // Safety check: refuse submit-like commands
  if (isSubmitLikeCommand(command.name, command.params)) {
    console.warn('[Extension] Refusing submit-like command:', command.name);
    sendResult(command.id, 'failure', { error: 'submit-refused' });
    return;
  }

  // Safety check: page mutations never run as direct commands; they must
  // arrive as proposals and be accepted by the user.
  if (MUTATION_ACTIONS.includes(command.name)) {
    console.warn('[Extension] Refusing direct mutation command:', command.name);
    sendResult(command.id, 'failure', { error: 'approval-required' });
    return;
  }

  if (bridgedTabId === null) {
    sendResult(command.id, 'failure', { error: 'no-target-tab' });
    return;
  }

  try {
    let tab;
    try {
      tab = await chrome.tabs.get(bridgedTabId);
    } catch (err) {
      // Bridged tab was closed or otherwise no longer exists
      console.error('[Extension] Bridged tab no longer available:', err);
      bridgedTabId = null;
      sendResult(command.id, 'failure', {
        error: 'no-target-tab',
        message: 'Bridged tab is no longer open. Ask the user to open the extension popup and select a new tab.'
      });
      return;
    }

    let result;
    switch (command.name) {
      case 'navigate':
        result = await executeNavigate(tab, command.params);
        break;
      case 'read-field':
        result = await executeReadField(tab, command.params);
        break;
      case 'read-page':
        result = await executeReadPage(tab);
        break;
      default:
        sendResult(command.id, 'failure', { error: 'unknown-command' });
        return;
    }

    sendResult(command.id, result.outcome, result.data);
  } catch (err) {
    console.error('[Extension] Command execution failed:', err);
    sendResult(command.id, 'failure', { error: 'execution-error', message: err.message });
  }
}

/**
 * Check if the current page has a challenge (CAPTCHA/OTP).
 * Conservative heuristic: look for common challenge indicators.
 */
async function checkForChallenge(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tabId },
      func: () => {
        // Look for common CAPTCHA/challenge indicators
        const captchaSelectors = [
          '[class*="captcha"]',
          '[id*="captcha"]',
          '[class*="recaptcha"]',
          '[id*="recaptcha"]',
          'iframe[src*="recaptcha"]',
          'iframe[src*="hcaptcha"]'
        ];

        for (const selector of captchaSelectors) {
          if (document.querySelector(selector)) {
            return { detected: true, type: 'captcha' };
          }
        }

        // Look for OTP/input fields that might indicate 2FA
        const otpIndicators = document.querySelectorAll('input[type="tel"], input[name*="otp"], input[id*="otp"], input[placeholder*="code" i]');
        if (otpIndicators.length > 0) {
          return { detected: true, type: 'otp' };
        }

        return { detected: false };
      }
    });

    return results[0].result;
  } catch (err) {
    console.error('[Extension] Challenge check failed:', err);
    return { detected: false };
  }
}

/** The failure for a navigation the user did not allow, with a message the agent can act on. */
function siteRefusal(origin, decision) {
  const askUser = 'Ask the user to click "Allow for this session" for it in the browser extension, wait until they say they have done so, then try again.';
  let reason;
  let message;
  if (decision === 'dismissed') {
    reason = 'declined';
    message = `The user chose not to allow ${origin}. Do not try again unless the user asks you to.`;
  } else if (decision === 'ended') {
    reason = 'ended';
    message = `The session ended before the site ${origin} was allowed. ${askUser}`;
  } else {
    reason = 'timeout';
    message = `The site ${origin} is not allowed for this session and the user did not decide in time. ${askUser}`;
  }
  return { outcome: 'failure', data: { error: 'origin-not-allowed', origin, reason, message } };
}

/**
 * Execute navigate command.
 *
 * Site access policy: an address is opened only if it is a web address whose
 * site is the tab's current site or one the user allowed this session. A
 * navigation the user just accepted as a proposal (`userApproved`) is the
 * user's own decision and proceeds, and its site is allowed from then on.
 * Refusals happen before anything is sent to the browser: the target is never
 * contacted.
 */
async function executeNavigate(tab, params, { userApproved = false } = {}) {
  if (!params.url) {
    return { outcome: 'failure', data: { error: 'missing-url' } };
  }

  const parsed = parseWebUrl(params.url);
  if (parsed.error === 'unsupported-scheme') {
    return {
      outcome: 'failure',
      data: {
        error: 'unsupported-scheme',
        message: `Only web addresses (http or https) can be opened; ${parsed.scheme} addresses are not allowed.`
      }
    };
  }
  if (parsed.error) {
    return {
      outcome: 'failure',
      data: {
        error: 'invalid-url',
        message: 'The address could not be understood. Give a full web address starting with http:// or https://.'
      }
    };
  }

  if (userApproved) {
    allowedOrigins.add(parsed.origin);
  } else {
    // Read the tab again: the current site is whatever it shows right now.
    let liveTab = tab;
    try {
      liveTab = await chrome.tabs.get(tab.id);
    } catch (err) {
      liveTab = tab;
    }
    const verdict = checkNavigation(parsed.url, liveTab);
    if (!verdict.allowed) {
      // Hold the command open while the user decides, as a proposal does. Nothing
      // is sent to the new site unless the user allows it.
      const isNew = recordSiteRequest(verdict.origin);
      if (isNew) {
        chrome.notifications.create(siteNotificationId(verdict.origin), {
          type: 'basic',
          iconUrl: 'icon.png',
          title: 'The assistant wants to open a site',
          message: `${verdict.origin} — choose below, or open the extension.`,
          buttons: [{ title: 'Allow for this session' }, { title: 'Not now' }],
          // Stays until acted on: it is the way to answer while the popup is closed.
          requireInteraction: true
        });
      }
      const decision = await waitForSiteDecision(verdict.origin);
      if (decision !== 'allowed') {
        return siteRefusal(verdict.origin, decision);
      }
    }
  }

  await chrome.tabs.update(tab.id, { url: parsed.url });

  // Check for challenge after navigation
  await new Promise(resolve => setTimeout(resolve, 1000)); // Wait for page load
  const challenge = await checkForChallenge(tab.id);

  if (challenge.detected) {
    console.warn('[Extension] Challenge detected:', challenge.type);
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon.png',
      title: 'Browser Control Paused',
      message: `Challenge detected (${challenge.type}). Please complete it manually.`
    });
    return { outcome: 'failure', data: { error: 'challenge-detected', challengeType: challenge.type } };
  }

  return { outcome: 'success', data: { url: params.url } };
}

/**
 * Execute read-field command.
 */
async function executeReadField(tab, params) {
  if (!params.selector) {
    return { outcome: 'failure', data: { error: 'missing-selector' } };
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (selector) => {
      const el = document.querySelector(selector);
      if (!el) {
        return { found: false };
      }
      return { found: true, value: el.value || el.textContent };
    },
    args: [params.selector]
  });

  const result = results[0].result;
  if (!result.found) {
    return { outcome: 'failure', data: { error: 'field-not-found' } };
  }

  return { outcome: 'success', data: { value: result.value } };
}

/**
 * Page-side function for read-page. Injected via chrome.scripting, so it
 * MUST be self-contained (no references to outer scope). Returns visible text
 * plus a numbered list of interactive elements, and stores the element
 * snapshot in the (isolated-world) window so later proposals can address
 * elements by index. Password values are never returned.
 */
function pageReadPage(limits) {
  const doc = document;
  if (!doc.body) {
    return { unreadable: true };
  }
  const view = doc.defaultView;

  const selfHidden = (el) => {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    const cs = view.getComputedStyle(el);
    return cs.display === 'none' || cs.visibility === 'hidden';
  };
  const isVisible = (el) => {
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ visibilityProperty: true });
    }
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (selfHidden(n)) return false;
    }
    return true;
  };

  // --- visible text ---
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TEXTAREA', 'SELECT']);
  const parts = [];
  let total = 0;
  let textTruncated = false;
  const walk = (node) => {
    if (textTruncated) return;
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/\s+/g, ' ').trim();
      if (t) {
        parts.push(t);
        total += t.length + 1;
        if (total > limits.maxTextChars) textTruncated = true;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    if (SKIP.has(node.tagName) || selfHidden(node)) return;
    for (const child of node.childNodes) walk(child);
  };
  walk(doc.body);
  let text = parts.join('\n');
  if (text.length > limits.maxTextChars) {
    text = text.slice(0, limits.maxTextChars);
    textTruncated = true;
  }
  if (textTruncated) text += '\n[...truncated]';

  // --- interactive elements ---
  const clip = (str, n) => {
    const v = String(str == null ? '' : str).replace(/\s+/g, ' ').trim();
    return v.length > n ? v.slice(0, n) + '…' : v;
  };
  const nameOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria) return clip(aria, 120);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map((id) => {
        const n = doc.getElementById(id);
        return n ? n.textContent : '';
      }).join(' ');
      if (clip(t, 120)) return clip(t, 120);
    }
    if (el.labels && el.labels.length) {
      const t = clip(el.labels[0].textContent, 120);
      if (t) return t;
    }
    const ph = el.getAttribute('placeholder');
    if (ph) return clip(ph, 120);
    const title = el.getAttribute('title');
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'a' || tag === 'button' || el.getAttribute('role')) {
      const t = clip(el.textContent, 120);
      if (t) return t;
    }
    if (title) return clip(title, 120);
    if (tag === 'input' && ['submit', 'button', 'reset'].includes(type)) return clip(el.value, 120);
    return clip(el.getAttribute('name') || el.id || '', 120);
  };

  const SELECTOR = 'a[href], button, input, select, textarea, [contenteditable=""], [contenteditable="true"], [role="button"], [role="link"]';
  const found = [];
  for (const el of doc.querySelectorAll(SELECTOR)) {
    if (el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') continue;
    if (!isVisible(el)) continue;
    found.push(el);
  }
  const listed = found.slice(0, limits.maxElements);

  const elements = listed.map((el, i) => {
    const tag = el.tagName.toLowerCase();
    const d = { index: i + 1, tag, name: nameOf(el) };
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type) d.type = type;
    if (tag === 'a') {
      d.href = el.href;
    } else if (tag === 'select') {
      const opts = Array.from(el.options);
      d.value = el.selectedIndex >= 0 ? clip(opts[el.selectedIndex].text, 120) : '';
      d.options = opts.slice(0, 50).map((o) => ({ value: o.value, label: clip(o.text, 80) }));
    } else if (tag === 'input' || tag === 'textarea') {
      if (type === 'password') {
        d.redacted = true; // presence only; the secret never leaves the page
      } else if (type === 'checkbox' || type === 'radio') {
        d.checked = Boolean(el.checked);
      } else if (el.value) {
        d.value = clip(el.value, 200);
      }
    }
    return d;
  });

  // Snapshot for index-addressed proposals. Lives in the page's isolated
  // world; a navigation destroys it, and the URL is checked on resolve.
  window.__myPiSnapshot = { url: location.href, elements: listed };

  return {
    url: location.href,
    title: doc.title,
    text,
    textTruncated,
    elements,
    elementCount: found.length,
    elementsTruncated: found.length > listed.length
  };
}

/**
 * Execute read-page: visible text + numbered interactive elements of the
 * bridged tab. Failure modes (restricted/non-HTML pages) return a structured
 * 'page-not-readable' outcome rather than throwing.
 */
async function executeReadPage(tab) {
  let results;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: pageReadPage,
      args: [READ_PAGE_LIMITS]
    });
  } catch (err) {
    return { outcome: 'failure', data: { error: 'page-not-readable', message: err.message } };
  }

  const page = results && results[0] && results[0].result;
  if (!page || page.unreadable) {
    return { outcome: 'failure', data: { error: 'page-not-readable', message: 'Page has no readable HTML document.' } };
  }
  lastSnapshot = { tabId: tab.id, url: page.url, elements: page.elements || [] };
  return { outcome: 'success', data: page };
}

/**
 * Page-side function for approved page mutations. Injected via
 * chrome.scripting, so it MUST be self-contained. Targets are addressed by
 * `params.index` (element number from the last read-page snapshot) or
 * `params.selector` (CSS). A stale/missing snapshot fails loudly rather than
 * re-resolving by guesswork.
 *
 * Only ever invoked for an accepted proposal (see executeApprovedProposal).
 */
function pageMutate(action, params) {
  const view = window;
  const fire = (el, names) => {
    for (const n of names) el.dispatchEvent(new view.Event(n, { bubbles: true }));
  };

  // --- resolve the target element ---
  let el = null;
  const hasIndex = params.index !== undefined && params.index !== null;
  if (hasIndex) {
    const snap = window.__myPiSnapshot;
    if (!snap) {
      return { error: 'no-page-snapshot', message: 'No read-page snapshot exists for this page. Call read-page first.' };
    }
    const candidate = snap.elements[Number(params.index) - 1];
    if (snap.url !== location.href || !candidate || !candidate.isConnected) {
      return { error: 'stale-element-index', message: 'Element index is no longer valid. Call read-page again.' };
    }
    el = candidate;
  } else if (params.selector) {
    el = document.querySelector(params.selector);
    if (!el) return { error: 'field-not-found' };
  } else if (action !== 'submit') {
    return { error: 'missing-target', message: 'Provide an element index or a selector.' };
  }

  switch (action) {
    case 'write-field': {
      if (params.value === undefined) return { error: 'missing-params' };
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        const proto = tag === 'TEXTAREA' ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        // Native setter so framework-controlled inputs (React etc.) see the change.
        if (desc && desc.set) desc.set.call(el, String(params.value)); else el.value = String(params.value);
        fire(el, ['input', 'change']);
      } else if (el.isContentEditable || ['', 'true'].includes(el.getAttribute('contenteditable'))) {
        el.textContent = String(params.value);
        fire(el, ['input']);
      } else {
        return { error: 'not-writable' };
      }
      return { written: true };
    }

    case 'select-option': {
      if (el.tagName !== 'SELECT') return { error: 'not-a-select' };
      const want = String(params.value);
      const opts = Array.from(el.options);
      let i = opts.findIndex((o) => o.value === want);
      if (i < 0) i = opts.findIndex((o) => o.text.trim() === want.trim());
      if (i < 0) return { error: 'option-not-found' };
      el.selectedIndex = i;
      fire(el, ['input', 'change']);
      return { selected: opts[i].value };
    }

    case 'set-checkbox': {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (el.tagName !== 'INPUT' || (type !== 'checkbox' && type !== 'radio')) return { error: 'not-a-checkbox' };
      const want = params.checked !== false;
      if (type === 'radio' && !want) return { error: 'cannot-uncheck-radio' };
      if (el.checked !== want) el.click(); // click fires the events pages listen for
      return { checked: el.checked };
    }

    case 'click': {
      el.click();
      return { clicked: true, href: el.href || null };
    }

    case 'submit': {
      let form = null;
      let control = null;
      if (el) {
        const type = (el.getAttribute('type') || '').toLowerCase();
        if (el.tagName === 'FORM') form = el;
        else if (el.tagName === 'BUTTON' || (el.tagName === 'INPUT' && (type === 'submit' || type === 'image'))) control = el;
        else if (el.form) form = el.form;
        else return { error: 'not-submittable' };
      } else {
        const forms = document.forms;
        if (forms.length === 1) form = forms[0];
        else return { error: 'ambiguous-form', message: forms.length + ' forms on page; specify a target.' };
      }
      if (control) {
        control.click();
      } else if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.submit();
      }
      return { submitted: true };
    }

    default:
      return { error: 'unknown-command' };
  }
}

/**
 * Execute an approved mutation (write-field, select-option, set-checkbox,
 * click, submit) in the bridged tab. Returns the standard { outcome, data }.
 */
async function executeMutation(tab, name, params) {
  let results;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: pageMutate,
      args: [name, params || {}]
    });
  } catch (err) {
    return { outcome: 'failure', data: { error: 'page-not-writable', message: err.message } };
  }
  const r = results && results[0] && results[0].result;
  if (!r) return { outcome: 'failure', data: { error: 'execution-error' } };
  if (r.error) {
    const { error, ...rest } = r;
    return { outcome: 'failure', data: { error, ...rest } };
  }
  return { outcome: 'success', data: r };
}

/**
 * Send a result back to the server.
 */
function sendResult(id, outcome, data = null) {
  const message = { type: 'result', id, outcome };
  if (data !== null) {
    message.data = data;
  }
  // A command held open (waiting for the user's decision about a site) can outlive the
  // connection, for example when the user disconnects: there is nobody left to answer.
  if (!ws || ws.readyState !== 1) {
    console.warn('[Extension] Dropping result for', id, '- not connected');
    return;
  }
  ws.send(JSON.stringify(message));
}

/**
 * Handle service worker suspension.
 * Clean up timers so they don't fire after suspension.
 */
chrome.runtime.onSuspend?.addListener(() => {
  console.log('[Extension] Service worker suspending');
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  // Pending proposals are lost on suspension (module state resets). The
  // server-side proposal timeout covers this window; the server re-proposes
  // if the user retries. Clear the timer so it cannot fire post-suspension.
  if (pendingProposal && pendingProposal.timer) {
    clearTimeout(pendingProposal.timer);
    pendingProposal = null;
  }
  // bridgedTabId resets automatically on suspension: Chrome re-runs this
  // script from the top when the SW wakes, so module-level state (including
  // bridgedTabId) returns to its default of null. The user must re-select a
  // tab after wake; the popup shows "No tab selected" until then.
});

/**
 * Decide a site access request from its notification. Only ids this extension created for a
 * request that is still pending are honoured, and only through the functions the popup uses.
 */
function handleSiteNotificationButton(notificationId, buttonIndex) {
  if (typeof notificationId !== 'string' || !notificationId.startsWith(SITE_NOTIFICATION_PREFIX)) return;
  const origin = notificationId.slice(SITE_NOTIFICATION_PREFIX.length);
  if (!siteRequests.includes(origin)) {
    clearSiteNotification(origin); // stale: decided elsewhere already
    return;
  }
  if (buttonIndex === 0) allowSiteRequest(origin);
  else if (buttonIndex === 1) dismissSiteRequest(origin);
}

chrome.notifications.onButtonClicked?.addListener(handleSiteNotificationButton);

// Clicking the body of the notification brings up the popup where the browser allows it.
chrome.notifications.onClicked?.addListener((notificationId) => {
  if (typeof notificationId !== 'string' || !notificationId.startsWith(SITE_NOTIFICATION_PREFIX)) return;
  try {
    const opened = chrome.action?.openPopup?.();
    if (opened && typeof opened.catch === 'function') opened.catch(() => {});
  } catch (err) {
    // The browser may require the popup to be opened by the user: the notification buttons still work.
  }
});

/**
 * Clear the bridge when the bridged tab is closed and notify the user.
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === bridgedTabId) {
    bridgedTabId = null;
    resetSiteAccess();
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icon.png',
      title: 'Bridged tab was closed',
      message: 'Bridged tab was closed. Please select a new tab.'
    });
  }
});

/**
 * Handle messages from popup.
 * This listener also serves as the wake-up handler for a suspended SW:
 * Chrome will wake the SW when a message arrives, re-running this script
 * from the top. All module-level variables reset to defaults, so any
 * previous connection state is lost. The popup will detect this and show
 * "Extension inactive" — the user must reopen the popup.
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'get-status') {
    const connected = ws !== null && ws.readyState === WebSocket.OPEN;
    sendResponse({
      connected: connected,
      paired: paired,
      url: SERVER_URL,
      userDisconnected: userDisconnected,
      bridgedTabId: bridgedTabId,
      // Pending approval proposal (id, name, params, description, expiresAt)
      // or null when no decision is awaiting the user.
      pendingProposal: publicProposalState(pendingProposal),
      // Site access policy: sites the agent asked for and was refused (the user
      // decides in the popup), and sites allowed for this session (read-only).
      siteRequests: [...siteRequests],
      allowedOrigins: [...allowedOrigins]
    });
    return false; // Synchronous response
  }

  if (message.type === 'allow-origin' || message.type === 'dismiss-origin') {
    // Only the extension's own popup may change site access: never a content
    // script, another extension, or anything that came from the server.
    if (!isOwnExtensionPage(sender)) {
      sendResponse({ success: false, error: 'forbidden' });
      return false;
    }
    const origin = typeof message.origin === 'string' ? message.origin : '';
    const changed = message.type === 'allow-origin' ? allowSiteRequest(origin) : dismissSiteRequest(origin);
    sendResponse({ success: changed, ...(changed ? {} : { error: 'unknown-request' }) });
    return false;
  }

  if (message.type === 'approve-proposal') {
    // User clicked Accept in the popup — execute against the bridged tab
    executeApprovedProposal().then((result) => {
      sendResponse(result);
    }).catch((err) => {
      sendResponse({ success: false, error: err.message });
    });
    return true; // Keep channel open for async response
  }

  if (message.type === 'reject-proposal') {
    // User clicked Reject — send rejection result without executing
    try {
      sendResponse(rejectPendingProposal());
    } catch (err) {
      sendResponse({ success: false, error: err.message });
    }
    return false;
  }

  if (message.type === 'select-tab') {
    chrome.tabs.get(message.tabId)
      .then(() => {
        if (message.tabId !== bridgedTabId) resetSiteAccess(); // a different tab starts a new session
        bridgedTabId = message.tabId;
        lastSnapshot = null; // snapshot belonged to the previously bridged tab
        sendResponse({ type: 'tab-selected', tabId: message.tabId });
      })
      .catch(() => {
        sendResponse({ success: false, error: 'tab-not-found' });
      });
    return true; // Keep channel open for async response
  }

  if (message.type === 'connect') {
    // If there's already an active connection, reject the new connect request
    if (ws !== null && ws.readyState === WebSocket.OPEN) {
      sendResponse({ success: false, error: 'already-connected' });
      return false;
    }

    // Clean up any stale socket reference (e.g. after SW restart)
    if (ws) {
      try { ws.close(); } catch (e) { /* ignore */ }
      ws = null;
    }

    // User clicked Connect with a pairing code
    connect(message.token).then((result) => {
      sendResponse(result);
    }).catch((err) => {
      sendResponse({ success: false, error: err.message });
    });
    return true; // Keep channel open for async response
  }

  if (message.type === 'disconnect') {
    // User clicked Disconnect
    disconnect();
    sendResponse({ success: true });
    return false;
  }
});