/**
 * In-memory audit log for tracking dispatched commands.
 */

class AuditLog {
  constructor() {
    this.entries = [];
    this.maxRetries = 3;
  }

  /**
   * Append an entry to the audit log.
   * @param {Object} entry - { commandId, name, target, timestamp, dispatchOutcome, executionOutcome? }
   */
  append(entry) {
    const record = {
      ...entry,
      timestamp: entry.timestamp || new Date().toISOString()
    };
    
    this.entries.push(record);
    
    // In a real implementation, we might want to cap the log size
    // For POC, we'll keep all entries in memory
    return record;
  }

  /**
   * Get all entries or filter by criteria.
   */
  getEntries(filter = null) {
    if (!filter) {
      return [...this.entries];
    }
    
    return this.entries.filter(entry => {
      for (const [key, value] of Object.entries(filter)) {
        if (entry[key] !== value) {
          return false;
        }
      }
      return true;
    });
  }

  /**
   * Find an entry by command ID.
   */
  findByCommandId(commandId) {
    return this.entries.find(entry => entry.commandId === commandId) || null;
  }

  /**
   * Update an entry with execution outcome.
   */
  updateExecutionOutcome(commandId, outcome, data = null) {
    const entry = this.findByCommandId(commandId);
    if (entry) {
      entry.executionOutcome = outcome;
      if (data) {
        entry.executionData = data;
      }
      return true;
    }
    return false;
  }

  /**
   * Append a proposal entry at propose time. The entry starts with
   * dispatchOutcome 'proposed' and gains approvalDecision / executionOutcome
   * fields when the user decides (see recordApprovalDecision).
   *
   * @param {string} commandId - Proposal correlation identifier.
   * @param {string} name - Action name.
   * @param {object} params - Action parameters.
   * @param {string} description - Human-readable summary shown for approval.
   */
  appendProposal(commandId, name, params, description) {
    return this.append({
      commandId,
      name,
      target: JSON.stringify(params),
      description,
      dispatchOutcome: 'proposed'
    });
  }

  /**
   * Record the user's decision on a pending proposal. Sets approvalDecision
   * ('accepted' | 'rejected' | 'expired') and, when supplied, folds result
   * data (execution outcome or rejection/timeout details) into the entry.
   *
   * For 'accepted', pair with updateExecutionOutcome() to capture the
   * execution result under the same correlation identifier.
   *
   * @param {string} commandId - Proposal correlation identifier.
   * @param {'accepted'|'rejected'|'expired'} approvalDecision
   * @param {object} [data] - Optional result payload (e.g. error details).
   */
  recordApprovalDecision(commandId, approvalDecision, data = null) {
    const entry = this.findByCommandId(commandId);
    if (!entry) {
      return false;
    }
    entry.approvalDecision = approvalDecision;
    if (data) {
      entry.approvalData = data;
    }
    return true;
  }

  /**
   * Clear all entries (for testing).
   */
  clear() {
    this.entries = [];
  }

  /**
   * Get log statistics.
   */
  getStats() {
    const total = this.entries.length;
    const success = this.entries.filter(e => e.dispatchOutcome === 'success').length;
    const failure = total - success;
    
    return { total, success, failure };
  }
}

export { AuditLog };