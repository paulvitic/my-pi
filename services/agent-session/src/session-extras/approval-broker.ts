/**
 * Approval broker (design D5). A mutation-gated tool asks for approval and waits; the service
 * shows the proposal in the chat page; the owner's decision resolves the wait. Nothing here runs a
 * tool: callers run it only on `approved`.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_APPROVAL_TIMEOUT_MS } from './types.ts';

export type ApprovalOutcome = 'approved' | 'rejected' | 'timeout' | 'cancelled';

export interface Proposal {
  readonly id: string;
  readonly tool: string;
  /** What will happen, in plain words, for the user to read. */
  readonly description: string;
  readonly hint?: string;
  /** Longer text the owner should read before deciding (for example the content to be saved). */
  readonly details?: string;
  readonly timeoutMs: number;
  readonly createdAt: string;
}

export type ApprovalEvent =
  | { readonly type: 'requested'; readonly proposal: Proposal }
  | { readonly type: 'resolved'; readonly id: string; readonly tool: string; readonly outcome: ApprovalOutcome };

export interface ProposalSpec {
  readonly tool: string;
  readonly description: string;
  readonly hint?: string;
  readonly details?: string;
  readonly timeoutMs?: number;
}

export type DecideResult = 'ok' | 'unknown' | 'already-decided';

const REMEMBERED_DECISIONS = 500;

export class ApprovalBroker {
  readonly #listeners = new Set<(event: ApprovalEvent) => void>();
  readonly #pending = new Map<string, { proposal: Proposal; settle: (outcome: ApprovalOutcome) => void }>();
  /** Ids already decided, so a late or repeated decision is told apart from an unknown id. */
  readonly #decided = new Set<string>();

  subscribe(listener: (event: ApprovalEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Proposals still waiting for a decision (for a page that connects late). */
  pending(): Proposal[] {
    return [...this.#pending.values()].map((p) => p.proposal);
  }

  /** Creates a proposal and resolves with how it ended. Aborting the signal cancels it. */
  request(spec: ProposalSpec, signal?: AbortSignal): Promise<ApprovalOutcome> {
    const proposal: Proposal = {
      id: randomUUID(),
      tool: spec.tool,
      description: spec.description,
      ...(spec.hint !== undefined ? { hint: spec.hint } : {}),
      ...(spec.details !== undefined ? { details: spec.details } : {}),
      timeoutMs: spec.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS,
      createdAt: new Date().toISOString(),
    };
    return new Promise<ApprovalOutcome>((resolve) => {
      const finish = (outcome: ApprovalOutcome): void => {
        if (!this.#pending.delete(proposal.id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.#remember(proposal.id);
        this.#emit({ type: 'resolved', id: proposal.id, tool: proposal.tool, outcome });
        resolve(outcome);
      };
      const onAbort = (): void => finish('cancelled');
      const timer = setTimeout(() => finish('timeout'), proposal.timeoutMs);
      this.#pending.set(proposal.id, { proposal, settle: finish });
      if (signal?.aborted) return finish('cancelled');
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#emit({ type: 'requested', proposal });
    });
  }

  /** Records the user's decision. The caller has already checked that the user may decide. */
  decide(id: string, decision: 'approve' | 'reject'): DecideResult {
    const entry = this.#pending.get(id);
    if (!entry) return this.#decided.has(id) ? 'already-decided' : 'unknown';
    entry.settle(decision === 'approve' ? 'approved' : 'rejected');
    return 'ok';
  }

  /** Cancels everything still waiting (conversation reset or shutdown). */
  cancelAll(): void {
    for (const { settle } of [...this.#pending.values()]) settle('cancelled');
  }

  #remember(id: string): void {
    this.#decided.add(id);
    if (this.#decided.size > REMEMBERED_DECISIONS) this.#decided.delete(this.#decided.values().next().value as string);
  }

  #emit(event: ApprovalEvent): void {
    for (const l of [...this.#listeners]) {
      try { l(event); } catch { /* a faulty listener must not break approvals */ }
    }
  }
}
