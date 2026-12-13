/**
 * Chrome extension background service worker.
 * Manages WebSocket connection to control server and executes commands.
 * Connection is initiated manually via popup; no auto-connect on install/startup.
 */

const SERVER_URL = 'ws://127.0.0.1:8765';
const RECONNECT_DELAY_MS = 3000;
const PROPOSAL_TIMEOUT_MS = 60000; // proposals expire after 60s without a decision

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
  pendingProposal = {
    id: message.id,
    name: message.name,
    params: message.params || {},
    description: message.description || '',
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
    expiresAt: proposal.expiresAt
  };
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
        result = await executeNavigate(tab, proposal.params);
        break;
      case 'read-field':
        result = await executeReadField(tab, proposal.params);
        break;
      case 'write-field':
        result = await executeWriteField(tab, proposal.params);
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
      case 'write-field':
        result = await executeWriteField(tab, command.params);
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

/**
 * Execute navigate command.
 */
async function executeNavigate(tab, params) {
  if (!params.url) {
    return { outcome: 'failure', data: { error: 'missing-url' } };
  }

  await chrome.tabs.update(tab.id, { url: params.url });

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
 * Execute write-field command.
 */
async function executeWriteField(tab, params) {
  if (!params.selector || params.value === undefined) {
    return { outcome: 'failure', data: { error: 'missing-params' } };
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (selector, value) => {
      const el = document.querySelector(selector);
      if (!el) {
        return { found: false };
      }
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { found: true };
    },
    args: [params.selector, params.value]
  });

  const result = results[0].result;
  if (!result.found) {
    return { outcome: 'failure', data: { error: 'field-not-found' } };
  }

  return { outcome: 'success', data: { selector: params.selector } };
}

/**
 * Send a result back to the server.
 */
function sendResult(id, outcome, data = null) {
  const message = { type: 'result', id, outcome };
  if (data !== null) {
    message.data = data;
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
 * Clear the bridge when the bridged tab is closed and notify the user.
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === bridgedTabId) {
    bridgedTabId = null;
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
      pendingProposal: publicProposalState(pendingProposal)
    });
    return false; // Synchronous response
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
        bridgedTabId = message.tabId;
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