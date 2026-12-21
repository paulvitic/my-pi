/**
 * Owns one user's conversation: run state, one run at a time, stop, reset, history, and the
 * translation of raw SDK session events into the service's small event set (design D4/D7).
 *
 * It depends only on `AgentSessionLike`/`SessionFactory`, so it is tested with a fake session.
 */

import { ApprovalBroker, type ApprovalEvent, type DecideResult, type Proposal } from './session-extras/approval-broker.ts';
import { InferenceGate, type GateHolder, type GateLease } from './inference-gate.ts';
import type { AgentSessionLike, HistoryEntry, RawSessionEvent, ServiceEvent, SessionFactory, ToolsStatus } from './types.ts';

export type HostState = 'idle' | 'running';
export type SendResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'busy' | 'empty' }
  /** Another user's run holds the local model; `holder` says who. */
  | { readonly ok: false; readonly reason: 'model-busy'; readonly holder: GateHolder };
export type StopResult = 'stopped' | 'idle';
export type ResetResult = 'ok' | 'busy';
export type HostListener = (event: ServiceEvent) => void;

/**
 * Pi names MCP tools `mcp__<server>__<tool>` and turns hyphens into underscores, so the same tool
 * can appear as `mcp__browser_control__propose_click`. Compare in one canonical spelling.
 */
export function canonicalToolName(name: string): string {
  const [prefix, server, ...tool] = name.split('__');
  if (prefix !== 'mcp' || server === undefined || tool.length === 0) return name;
  return `mcp__${server.replaceAll('_', '-')}__${tool.join('__').replaceAll('_', '-')}`;
}

/** The service event for a proposal waiting for the user's decision. */
export function approvalRequestEvent(p: Proposal): ServiceEvent {
  return { type: 'approval-request', id: p.id, tool: p.tool, description: p.description, ...(p.hint !== undefined ? { hint: p.hint } : {}), ...(p.details !== undefined ? { details: p.details } : {}), timeoutMs: p.timeoutMs };
}

export function approvalServiceEvent(e: ApprovalEvent): ServiceEvent {
  return e.type === 'requested' ? approvalRequestEvent(e.proposal) : { type: 'approval-resolved', id: e.id, outcome: e.outcome };
}

/** Longest a run may last before the service stops it (design D6c). */
export const DEFAULT_MAX_RUN_MS = 20 * 60_000;
/** After asking a stuck run to abort, how long before the host gives up waiting for it. */
const ABORT_GRACE_MS = 5_000;

/** Tool names that wait for the user's decision in the browser extension. */
const APPROVAL_TOOL = /^mcp__browser-control__propose-/;

export const isApprovalTool = (name: string): boolean => APPROVAL_TOOL.test(canonicalToolName(name));

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;

/** Plain-language message for a failure, without leaking stack traces or internals. */
export function friendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|fetch failed|network|connect/i.test(raw)) {
    return 'The language model could not be reached. Check that the model server is running, then try again.';
  }
  if (/401|403|unauthori[sz]ed|api key|credential/i.test(raw)) {
    return 'The language model rejected the request (credentials). Check the model configuration.';
  }
  const trimmed = raw.replace(/\s+/g, ' ').trim().slice(0, 200);
  return trimmed ? `Something went wrong: ${trimmed}` : 'Something went wrong while answering.';
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      const p = asRecord(part);
      return p && p['type'] === 'text' && typeof p['text'] === 'string' ? p['text'] : '';
    })
    .join('');
}

export interface HostOptions {
  /**
   * Create the session (and so the browser tools and their pairing code) right away and again
   * after each reset, instead of at the first message.
   */
  readonly eager?: boolean;
  /** The conversation owner (a user id), fixed for the host's life. Absent when identity is off. */
  readonly owner?: string;
  /** The owner's display name, shown to others when this user holds the local model. */
  readonly ownerName?: string;
  /** Shared by all hosts: only one run at a time uses the local model. A host without one is not gated. */
  readonly gate?: InferenceGate;
  /** Maximum run time; a longer run is stopped. Default 20 minutes. */
  readonly maxRunMs?: number;
  /** Called when a background (eager) session start fails; the next message retries. */
  readonly onStartError?: (err: unknown) => void;
}

export class SessionHost {
  private readonly factory: SessionFactory;
  private readonly eager: boolean;
  private readonly onStartError: (err: unknown) => void;
  private readonly gate: InferenceGate | undefined;
  private readonly maxRunMs: number;
  private readonly ownerName: string;
  private lease: GateLease | undefined;
  private runTimer: ReturnType<typeof setTimeout> | undefined;
  /** Identifies the current run, so a run that was given up on cannot end a later one. */
  private runId = 0;
  /** Approval proposals of this conversation; they are shown only to its owner. */
  readonly approvals = new ApprovalBroker();
  private creating: Promise<AgentSessionLike> | undefined;
  /** Bumped by every reset, so a session created for an abandoned conversation is not kept. */
  private generation = 0;
  private warned = false;
  private readonly listeners = new Set<HostListener>();
  private session: AgentSessionLike | undefined;
  private unsubscribe: (() => void) | undefined;
  private current: Promise<void> | undefined;
  private runState: HostState = 'idle';
  private aborting = false;
  private reportedError = false;
  /** User id of the most recent send, when identity is enabled (audit attribution, task 5.2). */
  lastUserId: string | undefined;
  /** User id that owns this conversation (fixed at construction). Undefined when identity is off. */
  readonly ownerUserId: string | undefined;
  /** Disposal of earlier sessions still in progress; a new session waits for it (helper processes hold ports). */
  private disposing: Promise<unknown> = Promise.resolve();
  private currentToolsStatus: ToolsStatus | undefined;

  constructor(factory: SessionFactory, options: HostOptions = {}) {
    this.factory = factory;
    this.eager = options.eager === true;
    this.onStartError = options.onStartError ?? (() => {});
    this.ownerUserId = options.owner;
    this.ownerName = options.ownerName ?? 'Someone';
    this.gate = options.gate;
    this.maxRunMs = options.maxRunMs ?? DEFAULT_MAX_RUN_MS;
    // Proposals reach the page through the conversation's own event stream.
    this.approvals.subscribe((e) => this.emit(approvalServiceEvent(e)));
  }

  /** Starts the session in the background so its helpers (browser tools) are ready before the first message. */
  warmUp(): Promise<void> {
    return this.ensureSession().then(
      () => undefined,
      (err: unknown) => {
        this.onStartError(err);
      },
    );
  }

  /** Whether the browser tools are available in the current conversation, once its session exists. */
  toolsStatus(): ToolsStatus | undefined {
    return this.currentToolsStatus;
  }

  get state(): HostState {
    return this.runState;
  }

  /** Receive every service event. Returns an unsubscribe function. */
  subscribe(listener: HostListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: ServiceEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A broken listener must not break the run.
      }
    }
  }

  /**
   * Starts a run in the background; returns immediately. Use `whenIdle()` to await it.
   * `userId` is recorded for audit attribution. A run needs the local model, which only one run
   * at a time may use across all users: when another user holds it the message is refused (not
   * queued) and the result says who holds it.
   */
  send(text: string, userId?: string): SendResult {
    if (this.runState === 'running') return { ok: false, reason: 'busy' };
    const message = text.trim();
    if (!message) return { ok: false, reason: 'empty' };
    if (this.gate) {
      const lease = this.gate.tryAcquire({ key: this.ownerUserId ?? 'local', displayName: this.ownerName });
      if (!lease.ok) return { ok: false, reason: 'model-busy', holder: lease.holder };
      this.lease = lease;
    }
    this.lastUserId = userId;
    this.runState = 'running';
    this.aborting = false;
    this.reportedError = false;
    const id = ++this.runId;
    this.runTimer = setTimeout(() => this.onRunTimeout(id), this.maxRunMs);
    this.current = this.run(message, id);
    return { ok: true };
  }

  /** Resolves when no run is active. */
  async whenIdle(): Promise<void> {
    while (this.current) await this.current;
  }

  /** A run went on too long: stop it as if the user had pressed stop, and tell them (design D6c). */
  private onRunTimeout(id: number): void {
    if (this.runState !== 'running' || this.runId !== id) return;
    this.aborting = true;
    this.emit({ type: 'error', message: 'That took too long, so I stopped it.' });
    void this.session?.abort().catch(() => undefined);
    // If the run does not wind down after the abort, give up waiting so the model is not held for good.
    const stuck = this.current;
    setTimeout(() => {
      if (this.runState === 'running' && this.runId === id && this.current === stuck) this.finishRun(true);
    }, ABORT_GRACE_MS);
  }

  /** Ends the run bookkeeping exactly once: state, timer, the model, and the run-end event. */
  private finishRun(aborted: boolean): void {
    if (this.runState !== 'running') return;
    this.runId++;
    if (this.runTimer) clearTimeout(this.runTimer);
    this.runTimer = undefined;
    this.lease?.release();
    this.lease = undefined;
    this.runState = 'idle';
    this.aborting = false;
    this.current = undefined;
    this.emit({ type: 'run-end', aborted });
  }

  private async run(message: string, id: number): Promise<void> {
    this.emit({ type: 'run-start' });
    try {
      const session = await this.ensureSession();
      // A degraded session (e.g. no browser tools) still works; say so once per conversation.
      if (session.warning && !session.toolsStatus && !this.warned) {
        this.warned = true;
        this.emit({ type: 'error', message: session.warning });
      }
      await session.prompt(message);
    } catch (err) {
      if (!this.aborting) this.emit({ type: 'error', message: friendlyError(err) });
    } finally {
      if (this.runId === id) this.finishRun(this.aborting);
    }
  }

  private ensureSession(): Promise<AgentSessionLike> {
    if (this.session) return Promise.resolve(this.session);
    if (!this.creating) {
      this.creating = this.createSession().finally(() => {
        this.creating = undefined;
      });
    }
    return this.creating;
  }

  private async createSession(): Promise<AgentSessionLike> {
    await this.disposing;
    const generation = this.generation;
    const session = await this.factory({ userId: this.ownerUserId ?? null, approvals: this.approvals });
    if (generation !== this.generation) {
      // The conversation was reset while this session was starting: discard it and start again.
      this.disposing = Promise.all([this.disposing, Promise.resolve(session.dispose()).catch(() => undefined)]);
      return this.createSession();
    }
    this.session = session;
    this.currentToolsStatus = session.toolsStatus;
    this.unsubscribe = session.subscribe((event) => this.onRaw(event));
    // Tell the page now, before any message, whether the browser tools came up.
    if (session.toolsStatus) {
      const { available, message } = session.toolsStatus;
      this.emit({ type: 'tools-status', available, ...(message !== undefined ? { message } : {}) });
    }
    return session;
  }

  private onRaw(event: RawSessionEvent): void {
    switch (event.type) {
      case 'message_update': {
        const inner = asRecord(event['assistantMessageEvent']);
        if (inner && inner['type'] === 'text_delta' && typeof inner['delta'] === 'string') {
          this.emit({ type: 'text-delta', delta: inner['delta'] });
        }
        return;
      }
      case 'tool_execution_start': {
        const name = String(event['toolName'] ?? '');
        this.emit({ type: 'tool-start', id: String(event['toolCallId'] ?? ''), name, approval: isApprovalTool(name) });
        return;
      }
      case 'tool_execution_end': {
        this.emit({
          type: 'tool-end',
          id: String(event['toolCallId'] ?? ''),
          name: String(event['toolName'] ?? ''),
          ok: event['isError'] !== true,
        });
        return;
      }
      case 'message_end': {
        // A run can end in a model error without throwing; surface it once.
        const m = asRecord(event['message']);
        if (m && m['role'] === 'assistant' && m['stopReason'] === 'error' && !this.reportedError && !this.aborting) {
          this.reportedError = true;
          this.emit({ type: 'error', message: friendlyError(m['errorMessage']) });
        }
        return;
      }
      default:
        return;
    }
  }

  /** Stops the active run; the conversation stays usable. */
  async stop(): Promise<StopResult> {
    if (this.runState !== 'running') return 'idle';
    this.aborting = true;
    try {
      await this.session?.abort();
    } catch {
      // The run is ending either way.
    }
    return 'stopped';
  }

  /** Starts a new conversation in this user's own session. Rejected while a run is active. */
  reset(): ResetResult {
    if (this.runState === 'running') return 'busy';
    this.generation++;
    this.warned = false;
    this.dropSession();
    if (this.eager) void this.warmUp();
    return 'ok';
  }

  private dropSession(): void {
    this.approvals.cancelAll();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    const session = this.session;
    this.session = undefined;
    this.currentToolsStatus = undefined;
    if (!session) return;
    let released: Promise<unknown>;
    try {
      released = Promise.resolve(session.dispose()).catch(() => undefined);
    } catch {
      released = Promise.resolve();
    }
    this.disposing = Promise.all([this.disposing, released]);
  }

  /** User and assistant text only: no tool arguments, results or reasoning. */
  history(): HistoryEntry[] {
    const out: HistoryEntry[] = [];
    for (const raw of this.session?.messages ?? []) {
      const m = asRecord(raw);
      if (!m) continue;
      if (m['role'] === 'user' || m['role'] === 'assistant') {
        const text = textOf(m['content']);
        if (text.trim()) out.push({ role: m['role'], text });
      }
    }
    return out;
  }

  /** Decides one of this conversation's waiting proposals. */
  decideApproval(id: string, decision: 'approve' | 'reject'): DecideResult {
    return this.approvals.decide(id, decision);
  }

  /** The conversation's waiting proposals as service events, for a page that connects late. */
  pendingApprovals(): ServiceEvent[] {
    return this.approvals.pending().map(approvalRequestEvent);
  }

  /** Stops any run and releases the session (service shutdown). */
  async dispose(): Promise<void> {
    await this.stop();
    await this.whenIdle();
    this.generation++;
    // A session still starting must be released too, or its helper processes would be left behind.
    await this.creating?.catch(() => undefined);
    this.dropSession();
    await this.disposing;
    this.listeners.clear();
  }
}
