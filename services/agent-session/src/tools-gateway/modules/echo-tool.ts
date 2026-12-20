import type { ToolContext, ToolHandlerResult } from '../types.ts';

/** Proof-of-concept in-process tool: echoes the message back with a little metadata. */
export async function echo(params: Record<string, unknown>, context: ToolContext): Promise<ToolHandlerResult> {
  const message = typeof params['message'] === 'string' ? params['message'] : '';
  return { text: JSON.stringify({ echoed: message, userId: context.userId, length: message.length }) };
}
