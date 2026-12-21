/**
 * Approval as one `tool_call` hook (design D5). Pi calls the hook before any tool runs; for a tool
 * that is mutation-gated it asks the owner in the chat page and blocks the call unless approved.
 * The same hook covers in-process tools and the tools of remote MCP services.
 */
import type { ApprovalBroker } from './approval-broker.ts';
import { DEFAULT_APPROVAL_TIMEOUT_MS, type ApprovalMetadata } from './types.ts';

/** How a gated tool is presented to the user. */
export interface GateInfo {
  /** Plain tool name for the proposal (without the Pi prefix). */
  readonly label: string;
  readonly approval?: ApprovalMetadata;
}

/** Returns gate info for a tool name as Pi reports it, or undefined when the tool needs no approval. */
export type GateLookup = (agentToolName: string) => GateInfo | undefined;

export interface ToolCallEventLike {
  readonly toolName: string;
  readonly input?: Record<string, unknown>;
}

export interface BlockResult {
  readonly block: true;
  readonly reason: string;
}

const MAX_ARG_CHARS = 200;

/** Human-readable description of what is about to happen: the template, or a plain default. */
export function renderApprovalDescription(label: string, approval: ApprovalMetadata | undefined, args: Record<string, unknown>): string {
  const show = (v: unknown): string => {
    const text = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
    return text.length > MAX_ARG_CHARS ? `${text.slice(0, MAX_ARG_CHARS)}…` : text;
  };
  const template = approval?.description;
  if (template !== undefined) return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in args ? show(args[key]) : m));
  const summary = Object.entries(args).map(([k, v]) => `${k}: ${show(v)}`).join(', ');
  return summary === '' ? `Run ${label}` : `Run ${label} (${summary})`;
}

/** Longest `details` text sent to the page (the knowledge store caps a page at 64 KB, with room for the rest). */
export const MAX_DETAILS_CHARS = 80_000;

/**
 * The longer text of an approval card, from the `details` template with the call's arguments filled in
 * in full (not shortened: the owner approves exactly this). Absent when the tool declares none.
 */
export function renderApprovalDetails(approval: ApprovalMetadata | undefined, args: Record<string, unknown>): string | undefined {
  const template = approval?.details;
  if (template === undefined) return undefined;
  const full = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v) ?? String(v));
  const text = template.replace(/\{(\w+)\}/g, (m, key: string) => (key in args ? full(args[key]) : m));
  return text.length > MAX_DETAILS_CHARS ? `${text.slice(0, MAX_DETAILS_CHARS)}…` : text;
}

export function createApprovalHook(options: { readonly gate: GateLookup; readonly approvals?: ApprovalBroker }):
  (event: ToolCallEventLike, ctx?: { readonly signal?: AbortSignal | undefined }) => Promise<BlockResult | undefined> {
  return async (event, ctx) => {
    const gate = options.gate(event.toolName);
    if (!gate) return undefined;
    if (!options.approvals) {
      return { block: true, reason: `${gate.label} changes something and needs the user's approval, but approvals are not available, so it was not run.` };
    }
    const details = renderApprovalDetails(gate.approval, event.input ?? {});
    const outcome = await options.approvals.request({
      tool: gate.label,
      description: renderApprovalDescription(gate.label, gate.approval, event.input ?? {}),
      ...(gate.approval?.hint !== undefined ? { hint: gate.approval.hint } : {}),
      ...(details !== undefined ? { details } : {}),
      timeoutMs: gate.approval?.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS,
    }, ctx?.signal);
    switch (outcome) {
      case 'approved':
        return undefined;
      case 'rejected':
        return { block: true, reason: `The user rejected this action (${gate.label}), so it was not done. Do not try it again; ask what they would like instead.` };
      case 'timeout':
        return { block: true, reason: `The user did not decide in time, so ${gate.label} was not done. Do not retry unless the user asks.` };
      case 'cancelled':
        return { block: true, reason: `The request was cancelled, so ${gate.label} was not done.` };
    }
  };
}
