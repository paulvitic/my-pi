/**
 * A scripted OpenAI-compatible chat server, so the real Pi agent loop can run end to end without a
 * real model. Rule: if the newest message is a tool result, answer with text that quotes it;
 * if the user message contains `CALL <tool> <json>`, call that tool with exactly those arguments;
 * if the user asks to "search", call `toolName` (default `mcp__mock__mock_search`); "use <tool>" calls that tool; otherwise reply with plain text.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

interface Msg { role: string; content?: unknown }

export interface FakeModel {
  readonly baseUrl: string;
  readonly requests: Msg[][];
  close(): Promise<void>;
}

const textOf = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: { text?: string }) => p.text ?? '').join('') : '';

export async function startFakeModel(toolName = 'mcp__mock__mock_search'): Promise<FakeModel> {
  const requests: Msg[][] = [];
  const http: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { messages?: Msg[]; stream?: boolean };
      const messages = body.messages ?? [];
      requests.push(messages);
      const last = messages[messages.length - 1];
      const send = (delta: Record<string, unknown>, finish: string | null): string =>
        `data: ${JSON.stringify({ id: 'cmpl-1', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      let sse = '';
      if (last?.role === 'tool') {
        sse = send({ role: 'assistant', content: `RESULT: ${textOf(last.content)}` }, null) + send({}, 'stop');
      } else if (/CALL \S+ \{/.test(textOf(last?.content))) {
        const text = textOf(last?.content);
        const m = /CALL (\S+) (\{[\s\S]*\})/.exec(text) as RegExpExecArray;
        sse = send({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: m[1], arguments: m[2] } }] }, null) + send({}, 'tool_calls');
      } else if (/search|use \S+/i.test(textOf(last?.content))) {
        const named = /use (\S+)/i.exec(textOf(last?.content))?.[1];
        const args = named === undefined || named.startsWith('mcp__') ? { query: 'cats' } : { message: 'hi', name: 'cup' };
        sse = send({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: named ?? toolName, arguments: JSON.stringify(args) } }] }, null) + send({}, 'tool_calls');
      } else {
        sse = send({ role: 'assistant', content: 'Hello there.' }, null) + send({}, 'stop');
      }
      sse += `data: ${JSON.stringify({ id: 'cmpl-1', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n` + 'data: [DONE]\n\n';
      if (body.stream === false) {
        res.writeHead(500); res.end('stream expected'); return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.end(sse);
    });
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const port = (http.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise<void>((r) => { http.closeAllConnections(); http.close(() => r()); }),
  };
}
