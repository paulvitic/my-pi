import { WebSocketServer } from 'ws';
import { randomUUID, randomBytes } from 'crypto';
import { AuditLog } from './audit-log.js';
import { isMutationAction, createStatusSnapshot } from '@my-pi/types';

const PORT = 8765;
const HOST = '127.0.0.1';

const PING_INTERVAL_MS = 15000; // Send ping every 15s to detect dead connections
const PONG_TIMEOUT_MS = 5000;   // Close if no pong within 5s
const DEFAULT_PROPOSAL_TIMEOUT_MS = 60_000; // Proposals expire after 60s without a decision

class ControlServer {
  constructor(options = {}) {
    this.port = options.port || PORT;
    this.pairingCode = options.pairingCode || options.pairingToken || randomBytes(4).toString('hex');
    this.wss = new WebSocketServer({ host: HOST, port: this.port });
    // Without a listener an 'error' (such as the port being in use) is thrown as an unhandled event.
    // Entry points pass `onListenError` to report it plainly; embedders that do not keep the throw.
    this.wss.on('error', (err) => {
      if (options.onListenError) options.onListenError(err, this.port);
      else throw err;
    });
    this.connectedClients = new Map(); // ws -> { paired: boolean, token: string|null, isAlive: boolean, pongTimer: Timeout|null }
    this.pendingCommands = new Map(); // commandId -> { resolve, reject, timeout }
    this.pendingProposals = new Map(); // proposalId -> { name, params, description, resolve, reject, timeout }
    this.auditLog = new AuditLog();
    this.pingInterval = null;
    this.setupHandlers();
    this.startPingLoop();
  }

  /**
   * Start the server-side ping loop to detect dead connections.
   * Sends a ping frame every PING_INTERVAL_MS. If a client doesn't
   * respond with a pong within PONG_TIMEOUT_MS, we consider it dead
   * and terminate the connection.
   */
  startPingLoop() {
    this.pingInterval = setInterval(() => {
      for (const [ws, state] of this.connectedClients.entries()) {
        if (state.isAlive === false) {
          // Previous ping got no response — terminate
          console.log('Terminating unresponsive client');
          ws.terminate();
          continue;
        }
        state.isAlive = false;
        state.pongTimer = setTimeout(() => {
          // No pong received — will be caught on next ping cycle
        }, PONG_TIMEOUT_MS);
        try {
          ws.ping();
        } catch (e) {
          // Socket already closing/destroyed
        }
      }
    }, PING_INTERVAL_MS);
  }

  stopPingLoop() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  setupHandlers() {
    this.wss.on('connection', (ws) => {
      console.log('Client connected');
      this.connectedClients.set(ws, { paired: false, token: null, isAlive: true, pongTimer: null });

      ws.on('pong', () => {
        const state = this.connectedClients.get(ws);
        if (state) {
          state.isAlive = true;
          if (state.pongTimer) {
            clearTimeout(state.pongTimer);
            state.pongTimer = null;
          }
        }
      });

      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());
          this.handleMessage(ws, message);
        } catch (err) {
          console.error('Invalid message format:', err);
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
        }
      });

      ws.on('close', () => {
        console.log('Client disconnected');
        
        // Clear any sensitive data associated with this connection
        const clientState = this.connectedClients.get(ws);
        if (clientState) {
          clientState.token = null;
          clientState.sensitiveData = new Map();
          if (clientState.pongTimer) {
            clearTimeout(clientState.pongTimer);
          }
        }
        
        this.connectedClients.delete(ws);
      });

      ws.on('error', (err) => {
        console.error('WebSocket error:', err);
        const state = this.connectedClients.get(ws);
        if (state && state.pongTimer) {
          clearTimeout(state.pongTimer);
        }
        this.connectedClients.delete(ws);
      });
    });
  }

  handleMessage(ws, message) {
    const clientState = this.connectedClients.get(ws);
    if (!clientState) return;

    // Handle pairing request
    if (message.type === 'pair') {
      if (message.token === this.pairingCode) {
        clientState.paired = true;
        clientState.token = message.token;
        ws.send(JSON.stringify({ type: 'pair-ack', success: true }));
        console.log('Client paired successfully');
      } else {
        ws.send(JSON.stringify({ type: 'pair-ack', success: false, reason: 'invalid-token' }));
        console.log('Pairing failed: invalid token');
      }
      return;
    }

    // Reject commands from unpaired clients
    if (!clientState.paired) {
      ws.send(JSON.stringify({ 
        type: 'error', 
        code: 'not-paired',
        message: 'Client must pair before sending commands' 
      }));
      return;
    }

    // Handle command result from extension (direct commands and proposals share this path)
    if (message.type === 'result') {
      this.handleResult(message);
      return;
    }

    // Reject unknown message types
    ws.send(JSON.stringify({ 
      type: 'error', 
      code: 'unknown-message-type',
      message: `Unknown message type: ${message.type}` 
    }));
  }

  /**
   * Handle an incoming `result` message. Proposal ids are handled distinctly
   * from command ids: a proposal resolves its promise for every outcome —
   * 'success', 'failure', or 'rejected' — so a user rejection never crashes
   * the server; the caller receives the full result message and decides.
   */
  handleResult(message) {
    // Proposal results take priority: ids come from randomUUID(), so a
    // collision between a pending command id and proposal id is impossible.
    const proposal = this.pendingProposals.get(message.id);
    if (proposal) {
      clearTimeout(proposal.timeout);
      this.pendingProposals.delete(message.id);

      // Map the result outcome to the approval decision for the audit log:
      //   success -> accepted (executed), failure -> expired/timeout-or-failed,
      //   rejected -> rejected (never executed)
      let approvalDecision;
      if (message.outcome === 'success') {
        approvalDecision = 'accepted';
      } else if (message.outcome === 'rejected') {
        approvalDecision = 'rejected';
      } else {
        // failure: could be a timeout or an execution failure after acceptance
        const isTimeout = message.data && message.data.error === 'proposal-timeout';
        approvalDecision = isTimeout ? 'expired' : 'accepted';
      }

      // Record the user's decision in the audit entry created at propose time.
      this.auditLog.recordApprovalDecision(message.id, approvalDecision, message.data);

      // Fold execution outcomes into the same audit entry under one
      // correlation identifier. A 'rejected' proposal never executed, so no
      // executionOutcome is recorded for it.
      if (approvalDecision !== 'rejected') {
        this.auditLog.updateExecutionOutcome(message.id, message.outcome, message.data);
      }

      proposal.resolve(message);
      return;
    }

    const pending = this.pendingCommands.get(message.id);
    if (pending) {
      clearTimeout(pending.timeout);

      // Update audit log with execution outcome
      this.auditLog.updateExecutionOutcome(message.id, message.outcome, message.data);

      pending.resolve(message);
      this.pendingCommands.delete(message.id);
    }
  }

  /**
   * Check if a command is submit-like and should be refused (server-side safety layer).
   */
  isSubmitLikeCommand(name, params) {
    const submitPatterns = [
      /^submit/i,
      /^click.*submit/i,
      /^press.*enter/i,
      /^form\.submit/i
    ];
    
    for (const pattern of submitPatterns) {
      if (pattern.test(name)) {
        return true;
      }
    }
    
    if (params.action && /submit/i.test(params.action)) {
      return true;
    }
    
    return false;
  }

  /**
   * Dispatch a command to the paired extension.
   * Returns a promise that resolves with the execution result.
   */
  async dispatchCommand(name, params = {}, timeoutMs = 5000) {
    // Server-side safety check: refuse submit-like commands
    if (this.isSubmitLikeCommand(name, params)) {
      this.auditLog.append({
        commandId: 'refused',
        name,
        target: JSON.stringify(params),
        dispatchOutcome: 'failure',
        error: 'submit-refused-server'
      });
      throw new Error('submit-refused');
    }

    // Server-side safety check: page mutations (entry, selection, click,
    // submit) never run as direct commands; they must be proposed and
    // accepted by the user (see proposeCommand).
    if (isMutationAction(name)) {
      this.auditLog.append({
        commandId: 'refused',
        name,
        target: JSON.stringify(params),
        dispatchOutcome: 'failure',
        error: 'approval-required-server'
      });
      throw new Error('approval-required');
    }

    const ws = this.getPairedConnection();
    
    if (!ws) {
      // Log failed dispatch
      this.auditLog.append({
        commandId: 'unknown',
        name,
        target: JSON.stringify(params),
        dispatchOutcome: 'failure',
        error: 'no-executor-available'
      });
      throw new Error('no-executor-available');
    }

    const commandId = randomUUID();
    const command = { type: 'command', id: commandId, name, params };

    // Log successful dispatch
    this.auditLog.append({
      commandId,
      name,
      target: JSON.stringify(params),
      dispatchOutcome: 'success'
    });

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCommands.delete(commandId);
        this.auditLog.updateExecutionOutcome(commandId, 'failure', { error: 'timeout' });
        reject(new Error('command-timeout'));
      }, timeoutMs);

      this.pendingCommands.set(commandId, { resolve, reject, timeout });
      ws.send(JSON.stringify(command));
    });
  }

  /**
   * Propose an action to the paired extension for user approval instead of
   * executing it immediately. Returns a promise that resolves with the
   * result message once the user decides or the timeout fires:
   *
   *   outcome 'success'            — user accepted; action executed successfully
   *   outcome 'failure'            — execution failed, OR data.error ===
   *                                  'proposal-timeout' when unanswered
   *   outcome 'rejected'           — user rejected; nothing was executed
   *
   * Safety: unknown submit-like command names are refused (same server-side
   * check as dispatchCommand); known mutation actions are proposable. Only one proposal may be pending at a time; proposing
   * while another is pending rejects with error 'busy'.
   *
   * @param {string} name - Action name, e.g. 'navigate'.
   * @param {object} params - Action parameters.
   * @param {string} description - Human-readable summary shown for approval.
   * @param {number} [timeoutMs] - Proposal expiry in ms (default 60s).
   */
  async proposeCommand(name, params = {}, description = '', timeoutMs = DEFAULT_PROPOSAL_TIMEOUT_MS) {
    // Server-side safety check: refuse submit-like commands (same as dispatch).
    // Known mutation actions (including 'submit') are exactly what proposals
    // exist for, so they skip this check and go to the user for a decision.
    if (!isMutationAction(name) && this.isSubmitLikeCommand(name, params)) {
      this.auditLog.append({
        commandId: 'refused',
        name,
        target: JSON.stringify(params),
        dispatchOutcome: 'failure',
        error: 'submit-refused-server'
      });
      throw new Error('submit-refused');
    }

    // Single-pending-proposal guard: only one action can await user decision
    if (this.pendingProposals.size > 0) {
      const busyResult = { type: 'result', id: null, outcome: 'failure', data: { error: 'busy' } };
      this.auditLog.append({
        commandId: 'rejected-busy',
        name,
        target: JSON.stringify(params),
        dispatchOutcome: 'failure',
        approvalDecision: 'rejected',
        error: 'busy'
      });
      return busyResult;
    }

    const ws = this.getPairedConnection();
    if (!ws) {
      this.auditLog.append({
        commandId: 'unknown',
        name,
        target: JSON.stringify(params),
        dispatchOutcome: 'failure',
        error: 'no-executor-available'
      });
      throw new Error('no-executor-available');
    }

    const proposalId = randomUUID();
    const proposalMessage = {
      type: 'propose',
      id: proposalId,
      name,
      params,
      description
    };

    // Log the proposal at propose time; decision updates it later.
    this.auditLog.appendProposal(proposalId, name, params, description);

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pendingProposals.get(proposalId);
        if (pending) {
          this.pendingProposals.delete(proposalId);
          // Audit as expired; the extension also sends a timeout failure result
          this.auditLog.recordApprovalDecision(proposalId, 'expired');
          resolve({ type: 'result', id: proposalId, outcome: 'failure', data: { error: 'proposal-timeout' } });
        }
      }, timeoutMs);

      this.pendingProposals.set(proposalId, { name, params, description, resolve, reject, timeout });
      ws.send(JSON.stringify(proposalMessage));
    });
  }

  getPairedConnection() {
    for (const [ws, state] of this.connectedClients.entries()) {
      if (state.paired && ws.readyState === 1) {
        return ws;
      }
    }
    return null;
  }

  /**
   * Local status snapshot (no extension round-trip). Used by the MCP `status`
   * tool. The bridged tab lives in the extension and is reported implicitly:
   * commands fail with 'no-target-tab' while none is selected.
   */
  getStatus() {
    return createStatusSnapshot({
      paired: this.hasExecutor(),
      pendingProposals: this.pendingProposals.size,
      pendingCommands: this.pendingCommands.size
    });
  }

  hasExecutor() {
    return this.getPairedConnection() !== null;
  }

  isPaired(ws) {
    const state = this.connectedClients.get(ws);
    return state ? state.paired : false;
  }

  close() {
    return new Promise((resolve) => {
      // Stop ping loop
      this.stopPingLoop();
      
      // Close all connected WebSocket clients first
      for (const [ws, state] of this.connectedClients.entries()) {
        if (state.pongTimer) {
          clearTimeout(state.pongTimer);
        }
        ws.close(1000, 'Server shutting down');
      }
      
      // Clear any pending command timeouts
      for (const [_, pending] of this.pendingCommands.entries()) {
        clearTimeout(pending.timeout);
        pending.reject(new Error('server-shutting-down'));
      }
      this.pendingCommands.clear();

      // Clear any pending proposal timeouts and mark entries expired
      for (const [proposalId, pending] of this.pendingProposals.entries()) {
        clearTimeout(pending.timeout);
        this.auditLog.recordApprovalDecision(proposalId, 'expired');
        pending.resolve({ type: 'result', id: proposalId, outcome: 'failure', data: { error: 'proposal-timeout' } });
      }
      this.pendingProposals.clear();
      
      // Then close the server
      this.wss.close(resolve);
    });
  }
}

/**
 * One plain line for a failed listen, or null when the error is something else. The port being
 * in use is by far the most common cause: another instance (a standalone one, or the one a
 * running agent session started) is already listening.
 */
function describeListenError(err, port) {
  if (err && err.code === 'EADDRINUSE') {
    return `Cannot start: port ${port} is already in use. Another browser-control or connection-manager process is probably running. Stop it, or choose another port with PORT=<number>.`;
  }
  return null;
}

/** For entry points: report a listen failure in one line and exit with status 1. */
function exitOnListenError(err, port) {
  console.error(describeListenError(err, port) ?? `Cannot start: ${err && err.message ? err.message : err}`);
  process.exit(1);
}

export { ControlServer, describeListenError, exitOnListenError };

// Start server if run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const server = new ControlServer({ port: Number(process.env.PORT) || undefined, onListenError: exitOnListenError });
  console.log(`Control server listening on ws://${HOST}:${server.port}`);
  console.log(`Pairing code: ${server.pairingCode}`);
  
  // Graceful shutdown with force timeout
  let shutdownTimeout = null;
  
  process.on('SIGINT', async () => {
    console.log('\nShutting down...');
    
    // Force exit after 3 seconds if graceful shutdown doesn't complete
    shutdownTimeout = setTimeout(() => {
      console.log('Forcing shutdown (timeout)');
      process.exit(1);
    }, 3000);
    
    try {
      await server.close();
      clearTimeout(shutdownTimeout);
      console.log('Server closed gracefully');
      process.exit(0);
    } catch (err) {
      console.error('Error during shutdown:', err);
      process.exit(1);
    }
  });
}