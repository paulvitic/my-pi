/**
 * Minimal MCP server over Streamable HTTP for session-extras tests. One read-only tool, `mock_search`,
 * returns canned results. Stateless: a fresh server and transport per request.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

export interface MockMcpServer {
  readonly url: string;
  readonly port: number;
  /** Headers of every request received, in order. */
  readonly seenHeaders: IncomingHttpHeaders[];
  /** `ok` answers normally; `hang` accepts requests and never responds; `error` makes the tool fail. */
  mode: 'ok' | 'hang' | 'error';
  close(): Promise<void>;
}

export const MOCK_RESULTS = ['alpha result', 'beta result'];

export async function startMockMcpServer(port = 0): Promise<MockMcpServer> {
  const state: { mode: MockMcpServer['mode'] } = { mode: 'ok' };
  const seenHeaders: IncomingHttpHeaders[] = [];

  const http: Server = createServer((req, res) => {
    seenHeaders.push(req.headers);
    if (state.mode === 'hang') return; // never respond
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      void (async () => {
        const mcp = new McpServer({ name: 'mock-mcp', version: '0.0.0' });
        mcp.registerTool('mock_search', { description: 'Canned search', inputSchema: { query: z.string() } }, async ({ query }) => {
          if (state.mode === 'error') return { isError: true, content: [{ type: 'text' as const, text: 'upstream exploded' }] };
          return { content: [{ type: 'text' as const, text: JSON.stringify({ query, results: MOCK_RESULTS }) }] };
        });
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on('close', () => { void transport.close(); void mcp.close(); });
        await mcp.connect(transport);
        const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
        await transport.handleRequest(req, res, body);
      })();
    });
  });

  await new Promise<void>((resolve) => http.listen(port, '127.0.0.1', resolve));
  const actual = (http.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${actual}/mcp`,
    port: actual,
    seenHeaders,
    get mode() { return state.mode; },
    set mode(m) { state.mode = m; },
    close: () => new Promise<void>((resolve) => { http.closeAllConnections(); http.close(() => resolve()); }),
  };
}
