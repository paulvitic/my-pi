/**
 * Popup script — manual pairing UI.
 * Manages connection state display and user interactions.
 * 
 * Handles three failure modes:
 * 1. WebSocket connection drops (server down) → polling detects it, shows Disconnected
 * 2. Service worker terminates (MV3 idle kill) → sendMessage throws, shows inactive
 * 3. Popup JS context dies (Chrome backgrounding) → visibility change triggers re-query
 */

let currentStatus = { connected: false, paired: false, url: '' };
let pollTimer = null;
let swIsAlive = true;
const TAB_POLL_INTERVAL_MS = 2000;
let tabPollTimer = null;

// Approval panel state
let lastPendingProposalId = null; // proposal currently shown in the approval view
let countdownTimer = null;
let decisionFeedbackTimer = null;

document.addEventListener('DOMContentLoaded', () => {
  // Get DOM elements
  const pairingPanel = document.getElementById('pairing-panel');
  const connectedPanel = document.getElementById('connected-panel');
  const codeInput = document.getElementById('code-input');
  const errorMessage = document.getElementById('error-message');
  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('status-text');
  const btnConnect = document.getElementById('btn-connect');
  const btnCancel = document.getElementById('btn-cancel');
  const btnDisconnect = document.getElementById('btn-disconnect');
  const tabList = document.getElementById('tab-list');
  const tabEntries = document.getElementById('tab-entries');
  const noTabSelected = document.getElementById('no-tab-selected');
  // Site access (may be absent in test harnesses that predate it)
  const siteRequestsEl = document.getElementById('site-requests');
  const siteRequestEntries = document.getElementById('site-request-entries');
  const allowedSitesEl = document.getElementById('allowed-sites');
  const allowedSiteEntries = document.getElementById('allowed-site-entries');
  const approvalPanel = document.getElementById('approval-panel');
  const proposalDescription = document.getElementById('proposal-description');
  const proposalTarget = document.getElementById('proposal-target');
  const proposalRaw = document.getElementById('proposal-raw');
  const proposalCountdown = document.getElementById('proposal-countdown');
  const btnAccept = document.getElementById('btn-accept');
  const btnReject = document.getElementById('btn-reject');
  const decisionFeedback = document.getElementById('decision-feedback');
  const lastDecision = document.getElementById('last-decision');

  // Initial status query
  queryStatus();

  // Poll for status updates every second
  pollTimer = setInterval(queryStatus, 1000);

  /**
   * When the popup becomes visible again (user switches back to it),
   * immediately re-query status. This handles the case where Chrome
   * backgrounded/froze the popup's JS context and it may have stale state.
   */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      queryStatus();
    }
  });

  /**
   * Also handle window focus — some Chrome versions don't fire
   * visibilitychange reliably for popups.
   */
  window.addEventListener('focus', () => {
    queryStatus();
  });

  /**
   * Query service worker for current status.
   */
  async function queryStatus() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'get-status' });
      swIsAlive = true;

      if (response) {
        const wasConnectedAndPaired = currentStatus.connected && currentStatus.paired;
        if (response.startedAt && currentStatus.startedAt && response.startedAt !== currentStatus.startedAt) {
          console.warn('[Popup] the extension background restarted; in-memory state was reset');
        }
        currentStatus = response;
        const nowConnectedAndPaired = currentStatus.connected && currentStatus.paired;

        // State transition detection — if we just lost connection, 
        // make sure UI updates even if polling had a hiccup
        if (wasConnectedAndPaired && !nowConnectedAndPaired) {
          showPairingPanel(false);
          stopTabPolling();
          hideApprovalPanel();
        }
        updateUI();

        // Approval view takes priority: when a proposal is pending, the popup
        // switches to the approval panel regardless of connection state.
        handleProposalState(response);
      }
    } catch (err) {
      // Service worker is suspended or unreachable
      swIsAlive = false;
      stopPolling();
      statusDot.classList.remove('connected', 'paired');
      statusText.textContent = 'Extension inactive';
      
      // Hide connected panel and show pairing panel with error
      connectedPanel.classList.add('hidden');
      approvalPanel.classList.add('hidden');
      pairingPanel.classList.remove('hidden');
      btnConnect.disabled = true;
      btnCancel.disabled = true;
      showError('Extension service is inactive. Close and reopen this popup to restart it.');
    }
  }

  /**
   * Site access: the addresses the assistant asked to open and was refused, with
   * Allow / Not now, and (read-only) the sites already allowed for this session.
   * Origins are shown as text only, never as HTML.
   */
  let lastSiteRenderKey = null;
  function renderSiteAccess() {
    if (!siteRequestsEl || !allowedSitesEl || !siteRequestEntries || !allowedSiteEntries) return;
    const requests = Array.isArray(currentStatus.siteRequests) ? currentStatus.siteRequests : [];
    const allowed = Array.isArray(currentStatus.allowedOrigins) ? currentStatus.allowedOrigins : [];

    // The popup polls every second. Rebuilding the buttons each time would replace the element
    // under the user's pointer between mouse-down and mouse-up, and the click would be lost.
    const key = JSON.stringify([requests, allowed]);
    if (key === lastSiteRenderKey) return;
    lastSiteRenderKey = key;

    siteRequestEntries.textContent = '';
    for (const origin of requests) {
      const row = document.createElement('div');
      row.className = 'site-request';

      const label = document.createElement('div');
      label.className = 'site-origin';
      label.textContent = origin;
      row.appendChild(label);

      const buttons = document.createElement('div');
      buttons.className = 'btn-row';
      const allow = document.createElement('button');
      allow.className = 'btn-accept';
      allow.textContent = 'Allow for this session';
      allow.addEventListener('click', () => decideSite('allow-origin', origin));
      const dismiss = document.createElement('button');
      dismiss.className = 'btn-reject';
      dismiss.textContent = 'Not now';
      dismiss.addEventListener('click', () => decideSite('dismiss-origin', origin));
      buttons.appendChild(allow);
      buttons.appendChild(dismiss);
      row.appendChild(buttons);
      siteRequestEntries.appendChild(row);
    }
    if (requests.length > 0) siteRequestsEl.classList.remove('hidden');
    else siteRequestsEl.classList.add('hidden');

    allowedSiteEntries.textContent = '';
    for (const origin of allowed) {
      const item = document.createElement('li');
      item.textContent = origin;
      allowedSiteEntries.appendChild(item);
    }
    if (allowed.length > 0) allowedSitesEl.classList.remove('hidden');
    else allowedSitesEl.classList.add('hidden');
  }

  async function decideSite(type, origin) {
    const allowing = type === 'allow-origin';
    let response;
    try {
      response = await chrome.runtime.sendMessage({ type, origin });
    } catch (err) {
      console.error('Failed to send site decision:', err);
      response = { success: false, error: 'unreachable' };
    }
    // Say what happened: a silent miss looks exactly like a click that was never registered.
    if (response && response.success) {
      showDecisionFeedback(allowing ? 'success' : 'rejected', allowing ? `Allowed ${origin} for this session.` : `Dismissed ${origin}.`);
    } else {
      const why = {
        'unknown-request': 'that request is no longer waiting (it timed out, was replaced, or the extension restarted)',
        forbidden: 'the extension refused the message',
        unreachable: 'the extension did not answer'
      }[response && response.error] || 'unknown reason';
      console.warn('[Popup] site decision not applied:', type, origin, response);
      showDecisionFeedback('expired', `Could not ${allowing ? 'allow' : 'dismiss'} ${origin}: ${why}.`);
    }
    queryStatus();
  }

  /**
   * Update UI based on current status.
   */
  function updateUI() {
    renderSiteAccess();
    if (currentStatus.connected && currentStatus.paired) {
      // Connected and paired — show connected panel and tab list
      statusDot.classList.add('connected', 'paired');
      statusText.textContent = `Connected to ${currentStatus.url}`;
      pairingPanel.classList.add('hidden');
      connectedPanel.classList.remove('hidden');
      btnConnect.disabled = false;
      btnCancel.disabled = false;
      tabList.classList.remove('hidden');
      startTabPolling();
      refreshTabList();
    } else if (currentStatus.connected && !currentStatus.paired) {
      // Connecting — keep showing pairing panel with "Connecting..." message
      statusDot.classList.remove('connected', 'paired');
      statusText.textContent = 'Connecting…';
      pairingPanel.classList.remove('hidden');
      connectedPanel.classList.add('hidden');
      btnConnect.disabled = true;
      btnCancel.disabled = true;
    } else {
      // Disconnected — show pairing form (preserve input)
      showPairingPanel(false);
    }
  }

  /**
   * Handle pending-proposal state from the get-status response.
   * Shows or hides the approval view; updates the countdown while shown.
   */
  function handleProposalState(status) {
    const proposal = status && status.pendingProposal ? status.pendingProposal : null;

    if (!proposal) {
      hideApprovalPanel();
      return;
    }

    // Same proposal still pending — just refresh countdown/target info
    if (proposal.id === lastPendingProposalId) {
      updateCountdown(proposal);
      return;
    }

    // New proposal arrived — render the approval view
    lastPendingProposalId = proposal.id;
    decisionFeedback.style.display = 'none';
    proposalDescription.textContent = proposal.description || `Execute ${proposal.name}`;

    const bridgedTabId = currentStatus.bridgedTabId;
    const tabLine = bridgedTabId
      ? `Will act on bridged tab #${bridgedTabId}`
      : 'No tab selected — action cannot run until a tab is selected';
    // Extension-derived lines (target element, value/option/destination)
    // follow the tab line so the user sees exactly what will change.
    const summary = Array.isArray(proposal.summary) ? proposal.summary : [];
    proposalTarget.textContent = [tabLine, ...summary].join('\n');

    proposalRaw.textContent = JSON.stringify(
      { name: proposal.name, params: proposal.params },
      null, 2
    );

    showApprovalPanel();
    updateCountdown(proposal);
  }

  /**
   * Show the approval panel, hiding the normal views.
   */
  function showApprovalPanel() {
    lastDecision.className = '';
    lastDecision.textContent = '';
    pairingPanel.classList.add('hidden');
    connectedPanel.classList.add('hidden');
    approvalPanel.classList.remove('hidden');
    btnAccept.disabled = false;
    btnReject.disabled = false;
  }

  /**
   * Hide the approval panel and return to the normal view.
   */
  function hideApprovalPanel() {
    lastPendingProposalId = null;
    stopCountdown();
    if (approvalPanel) {
      approvalPanel.classList.add('hidden');
    }
    // Restore the underlying view based on connection state
    if (currentStatus.connected && currentStatus.paired) {
      connectedPanel.classList.remove('hidden');
    } else if (!swIsAlive) {
      // SW dead — queryStatus() manages its own panels; nothing to restore.
    } else {
      pairingPanel.classList.remove('hidden');
    }
  }

  /**
   * Render the seconds-remaining countdown for the pending proposal.
   */
  function updateCountdown(proposal) {
    stopCountdown();
    const tick = () => {
      const remainingMs = proposal.expiresAt - Date.now();
      if (remainingMs <= 0) {
        proposalCountdown.textContent = 'Expired';
        stopCountdown();
        // The next status poll will clear the pending proposal; wait for it.
        return;
      }
      proposalCountdown.textContent = `Expires in ${Math.ceil(remainingMs / 1000)}s`;
    };
    tick();
    countdownTimer = setInterval(tick, 500);
  }

  function stopCountdown() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  /**
   * Show a brief decision/feedback banner in the normal view.
   * @param {'success'|'rejected'|'expired'} kind
   */
  function showDecisionFeedback(kind, message) {
    lastDecision.style.display = '';
    lastDecision.className = '';
    lastDecision.classList.add(kind);
    lastDecision.textContent = message;
    if (decisionFeedbackTimer) clearTimeout(decisionFeedbackTimer);
    decisionFeedbackTimer = setTimeout(() => {
      lastDecision.className = '';
      lastDecision.style.display = 'none';
      lastDecision.textContent = '';
    }, 8000);
  }

  /**
   * Accept button — ask the service worker to execute the approved action.
   */
  btnAccept.addEventListener('click', async () => {
    btnAccept.disabled = true;
    btnReject.disabled = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: 'approve-proposal' });
      hideApprovalPanel();
      // Refresh status immediately so the UI settles on the new state
      queryStatus();
      if (!response || !response.success) {
        showDecisionFeedback('rejected', `Could not run the approved action: ${(response && response.error) || 'unknown error'}`);
      }
    } catch (err) {
      hideApprovalPanel();
      showDecisionFeedback('rejected', `Service worker unreachable: ${err.message}`);
    }
  });

  /**
   * Reject button — tell the service worker to reject without executing.
   */
  btnReject.addEventListener('click', async () => {
    btnAccept.disabled = true;
    btnReject.disabled = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: 'reject-proposal' });
      hideApprovalPanel();
      showDecisionFeedback('rejected', 'Action rejected. Nothing was executed.');
      queryStatus();
    } catch (err) {
      hideApprovalPanel();
      showDecisionFeedback('expired', `Proposal expired or service worker unreachable.`);
    }
  });

  /**
   * Show the pairing panel.
   * @param {boolean} clearInput - If true, clears the code input field.
   */
  function showPairingPanel(clearInput = false) {
    statusDot.classList.remove('connected', 'paired');
    statusText.textContent = 'Disconnected';
    pairingPanel.classList.remove('hidden');
    connectedPanel.classList.add('hidden');
    btnConnect.disabled = false;
    btnCancel.disabled = false;
    if (clearInput) {
      codeInput.value = '';
    }
    hideError();
  }

  /**
   * Query open tabs and render them as clickable rows for bridging.
   * Shows favicon + title (truncated) + URL hostname.
   * Highlights the currently bridged tab; shows a notice when none selected.
   */
  async function refreshTabList() {
    let tabs = [];
    try {
      tabs = await chrome.tabs.query({});
    } catch (err) {
      console.error('Failed to query tabs:', err);
      return;
    }

    const bridgedTabId = currentStatus.bridgedTabId ?? null;

    if (bridgedTabId === null) {
      noTabSelected.style.display = 'block';
    } else {
      noTabSelected.style.display = 'none';
    }

    tabEntries.textContent = '';

    // Sort by most recently accessed first
    const sorted = [...tabs].sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));

    for (const tab of sorted) {
      const row = document.createElement('div');
      row.className = 'tab-entry';
      if (tab.id === bridgedTabId) {
        row.classList.add('bridged');
      }

      if (tab.favIconUrl) {
        const favicon = document.createElement('img');
        favicon.src = tab.favIconUrl;
        favicon.onerror = () => { favicon.style.visibility = 'hidden'; };
        row.appendChild(favicon);
      }

      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = tab.title || '(untitled)';
      title.title = tab.title || '';
      row.appendChild(title);

      let hostname = '';
      try {
        hostname = new URL(tab.url).hostname;
      } catch (e) { /* chrome:// etc. */ }
      const host = document.createElement('span');
      host.className = 'tab-host';
      host.textContent = hostname;
      row.appendChild(host);

      row.addEventListener('click', async () => {
        try {
          const response = await chrome.runtime.sendMessage({ type: 'select-tab', tabId: tab.id });
          if (response && response.type === 'tab-selected') {
            currentStatus.bridgedTabId = response.tabId;
            refreshTabList();
          }
        } catch (err) {
          console.error('Failed to select tab:', err);
        }
      });

      tabEntries.appendChild(row);
    }
  }

  function startTabPolling() {
    if (!tabPollTimer) {
      tabPollTimer = setInterval(refreshTabList, TAB_POLL_INTERVAL_MS);
    }
  }

  function stopTabPolling() {
    if (tabPollTimer) {
      clearInterval(tabPollTimer);
      tabPollTimer = null;
    }
  }

  function showError(msg) {
    errorMessage.textContent = msg;
    errorMessage.style.display = 'block';
  }

  function hideError() {
    errorMessage.textContent = '';
    errorMessage.style.display = 'none';
  }

  /**
   * Connect button — send pairing request to service worker.
   */
  btnConnect.addEventListener('click', async () => {
    const code = codeInput.value.trim().toLowerCase();
    if (!code) {
      showError('Please enter a pairing code.');
      return;
    }

    // Re-check SW liveness before proceeding
    try {
      await chrome.runtime.sendMessage({ type: 'get-status' });
      swIsAlive = true;
    } catch (err) {
      swIsAlive = false;
      stopPolling();
      statusText.textContent = 'Extension inactive';
      showError('Extension service is inactive. Close and reopen this popup.');
      btnConnect.disabled = true;
      return;
    }

    // Stop polling while we have an in-flight connect request
    stopPolling();

    btnConnect.disabled = true;
    btnCancel.disabled = true;
    hideError();
    statusText.textContent = 'Connecting…';

    try {
      const result = await chrome.runtime.sendMessage({
        type: 'connect',
        token: code
      });

      swIsAlive = true;

      if (result && result.success) {
        currentStatus = { connected: true, paired: true, url: 'ws://127.0.0.1:8765', bridgedTabId: null };
        updateUI();
        startPolling();
      } else {
        showError(result?.error === 'invalid-token'
          ? 'Invalid pairing code. Please check and try again.'
          : `Connection failed: ${result?.error || 'unknown error'}`);
        btnConnect.disabled = false;
        btnCancel.disabled = false;
        statusText.textContent = 'Disconnected';
        startPolling();
      }
    } catch (err) {
      swIsAlive = false;
      stopPolling();
      statusDot.classList.remove('connected', 'paired');
      statusText.textContent = 'Extension inactive';
      showError('Extension service became inactive during connection. Close and reopen this popup.');
      btnConnect.disabled = true;
    }
  });

  /**
   * Cancel button — clear input and return to initial state.
   */
  btnCancel.addEventListener('click', () => {
    codeInput.value = '';
    hideError();
    codeInput.focus();
  });

  /**
   * Disconnect button — send disconnect message to service worker.
   */
  btnDisconnect.addEventListener('click', async () => {
    // Re-check SW liveness
    try {
      await chrome.runtime.sendMessage({ type: 'get-status' });
      swIsAlive = true;
    } catch (err) {
      swIsAlive = false;
      stopPolling();
      statusText.textContent = 'Extension inactive';
      showError('Extension service is inactive. Close and reopen this popup.');
      btnDisconnect.disabled = true;
      return;
    }

    try {
      await chrome.runtime.sendMessage({ type: 'disconnect' });
    } catch (err) {
      console.log('Disconnect message failed:', err.message);
    }
    currentStatus = { connected: false, paired: false, url: '' };
    showPairingPanel(true);
    stopTabPolling();
    startPolling();
  });

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    if (!pollTimer) {
      pollTimer = setInterval(queryStatus, 1000);
    }
  }

  // Clean up polling when popup is about to close
  window.addEventListener('beforeunload', () => {
    stopPolling();
    stopTabPolling();
  });
});