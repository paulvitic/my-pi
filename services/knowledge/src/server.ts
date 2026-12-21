/**
 * The Knowledge MCP server: Streamable HTTP at `/mcp`, stateless (a fresh MCP server per request),
 * and every request must carry a valid signed token. The user is the token's subject and nothing else.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { TokenError, verifyToken } from '@my-pi/service-token';
import { DEFAULT_HOST, requireTokenSecret } from './config.ts';
import type { PageStore } from './store.ts';
import { registerKnowledgeTools } from './tools.ts';

/** The audience tokens for this service are addressed to. */
export const KNOWLEDGE_AUDIENCE = 'knowledge';
const MAX_REQUEST_BYTES = 1024 * 1024;

export interface KnowledgeServerOptions {
  readonly store: PageStore;
  /** At least 32 bytes, shared with the service that mints tokens. */
  readonly secret: string;
  /** Default 127.0.0.1: reachable only from this machine. */
  readonly host?: string;
  /** Default 0 (the system chooses). */
  readonly port?: number;
  readonly log?: (message: string) => void;
  /** Replaces the clock used to check expiry (tests). */
  readonly now?: () => Date;
}

export interface RunningKnowledgeServer {
  readonly url: string;
  readonly port: number;
  readonly host: string;
  close(): Promise<void>;
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

async function readBody(req: IncomingMessage): Promise<Buffer | 'too-large'> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_REQUEST_BYTES) return 'too-large';
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function startKnowledgeServer(options: KnowledgeServerOptions): Promise<RunningKnowledgeServer> {
  const secret = requireTokenSecret(options.secret);
  const log = options.log ?? (() => {});
  const host = options.host ?? DEFAULT_HOST;

  const http = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname !== '/mcp') return send(res, 404, { error: 'not found' });

        // Identify the caller first: nothing else about the request is looked at without a valid token.
        const header = req.headers['authorization'];
        const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
        if (!match) return send(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
        let userId: string;
        try {
          userId = (await verifyToken(match[1] as string, { secret, aud: KNOWLEDGE_AUDIENCE, ...(options.now ? { now: options.now() } : {}) })).sub;
        } catch (err) {
          log(`rejected a request: ${err instanceof TokenError ? err.code : 'invalid token'}`);
          return send(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
        }

        if (req.method !== 'POST') return send(res, 405, rpcError(-32000, 'Method not allowed.'), { allow: 'POST' });
        const raw = await readBody(req);
        if (raw === 'too-large') return send(res, 413, rpcError(-32000, 'Request too large.'));
        let body: unknown;
        try {
          body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : undefined;
        } catch {
          return send(res, 400, rpcError(-32700, 'Parse error.'));
        }

        const mcp = new McpServer({ name: 'knowledge', version: '0.1.0' });
        registerKnowledgeTools(mcp, options.store, userId, log);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on('close', () => { void transport.close(); void mcp.close(); });
        await mcp.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (err) {
        log(`request failed: ${err instanceof Error ? err.message : String(err)}`);
        if (!res.headersSent) send(res, 500, rpcError(-32603, 'Internal error.'));
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port ?? 0, host, () => { http.off('error', reject); resolve(); });
  });
  const port = (http.address() as AddressInfo).port;
  return {
    url: `http://${host.includes(':') ? `[${host}]` : host}:${port}/mcp`,
    port,
    host,
    close: () => new Promise<void>((resolve) => { http.closeAllConnections(); http.close(() => resolve()); }),
  };
}
