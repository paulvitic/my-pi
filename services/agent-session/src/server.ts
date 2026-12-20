/**
 * Local HTTP interface (design D5, D6).
 *
 *   POST /api/messages   { "message": "..." }   -> 202 | 400 | 409
 *   GET  /api/events                            -> server-sent events (design D4 events)
 *   POST /api/stop                              -> { stopped }
 *   POST /api/reset                             -> 200 | 409
 *   POST /api/approvals  { id, decision }       -> 200 | 400 | 404 | 409   (your own conversation only)
 *   GET  /api/history                           -> { messages, running }
 *   GET  /, /index.html, /chat.css, ...         -> the chat page (fixed allow-list)
 *
 * Built on node:http only. Listens on loopback. Because this service can drive an agent that
 * can act in the user's logged-in browser, every request is checked so that other web pages
 * cannot reach it: Host header (DNS rebinding), Origin header, JSON content type on writes, and
 * no CORS headers are ever sent.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { InvalidTokenError, type UserContext } from '@my-pi/identity';
import type { HistoryEntry, ServiceEvent, ToolsStatus } from './types.ts';
import type { ResetResult, SendResult, StopResult } from './session-host.ts';
import type { DecideResult } from './session-extras/approval-broker.ts';
import { authorizeRequest, sendUnauthorized, type AuthOptions } from './auth-middleware.ts';

/** The part of the session host the server needs (the real `SessionHost` satisfies it). */
export interface ChatHost {
  readonly state: 'idle' | 'running';
  subscribe(listener: (event: ServiceEvent) => void): () => void;
  send(text: string, userId?: string): SendResult;
  stop(): Promise<StopResult>;
  reset(): ResetResult;
  history(): HistoryEntry[];
  /** Whether the browser tools are available in the current conversation, once its session exists. */
  toolsStatus?(): ToolsStatus | undefined;
  /** Decide one of this conversation's waiting proposals. */
  decideApproval?(id: string, decision: 'approve' | 'reject'): DecideResult;
  /** This conversation's waiting proposals as events, for a page that connects late. */
  pendingApprovals?(): ServiceEvent[];
}

/** Finds the caller's own conversation host (made on first contact; no session is started by that). */
export interface HostProvider {
  getOrCreate(userId: string | undefined, displayName?: string): ChatHost;
}

export interface ServerOptions {
  /** One conversation host for everyone (tests, and the single-user case). */
  readonly host?: ChatHost;
  /** One conversation host per user; used instead of `host` when given. */
  readonly hosts?: HostProvider;
  /** Directory holding the chat page files. */
  readonly staticDir: string;
  /** 0 lets the operating system choose a free port. */
  readonly port: number;
  /** Milliseconds between event-stream keep-alive comments. */
  readonly heartbeatMs?: number;
  /** Identity configuration. Absent = identity disabled (pre-identity behavior, zero change). */
  readonly auth?: AuthOptions;
  /** Handler for /api/auth/* endpoints. Required when auth.enabled is true. */
  readonly authRoutes?: AuthRouteHandler;
  /** Optional structured log sink for audit attribution (task 5.2). Receives one JSON line per authenticated request. */
  readonly onAudit?: (entry: AuditEntry) => void;
  /** Bulk session revocation for admin/owner use (task 5.3). Required when identity is enabled and bulk revoke is desired. */
  readonly revokeSessions?: (userId: string) => Promise<number>;
}

/** A single audit record for an authenticated API request. */
export interface AuditEntry {
  readonly timestamp: string;
  readonly method: string;
  readonly path: string;
  readonly userId: string | undefined;
  readonly statusCode: number;
}

/** Parsed JSON body of an authenticated request, plus the verified user when identity is on. */
export interface AuthedRequest {
  readonly body: Record<string, unknown> | undefined;
  readonly user: UserContext | undefined;
}

/** Contract for the /api/auth/* endpoint family (challenge/register/login). */
export interface AuthRouteHandler {
  /** Handle an /api/auth/* request. The response must be fully written by the handler. */
  handle(path: string, method: string, req: IncomingMessage, res: ServerResponse): Promise<void>;
}

export interface RunningServer {
  readonly server: Server;
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

export const MAX_BODY_BYTES = 64 * 1024;
const LOOPBACK = '127.0.0.1';

/** Fixed allow-list: URL path -> file name and content type. No path is ever built from the URL. */
const STATIC_FILES: Readonly<Record<string, { file: string; type: string }>> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/chat.css': { file: 'chat.css', type: 'text/css; charset=utf-8' },
  '/chat-core.js': { file: 'chat-core.js', type: 'text/javascript; charset=utf-8' },
  '/chat-ui.js': { file: 'chat-ui.js', type: 'text/javascript; charset=utf-8' },
  '/auth.js': { file: 'auth.js', type: 'text/javascript; charset=utf-8' },
  '/login.js': { file: 'login.js', type: 'text/javascript; charset=utf-8' },
  '/webauthn.js': { file: 'webauthn.js', type: 'text/javascript; charset=utf-8' },
};

/** Scripts, styles and connections only from this origin; nothing may embed the page. */
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const SAFE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...SAFE_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BodyTooLarge());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { staticDir } = options;
  if (!options.host && !options.hosts) throw new Error('startServer needs a host or a host provider');
  /** The caller's own conversation: another user's is never reachable from a request. */
  const hostFor = (user: UserContext | undefined): ChatHost =>
    options.hosts ? options.hosts.getOrCreate(user?.userId, user?.displayName) : (options.host as ChatHost);
  const authOptions: AuthOptions = options.auth ?? { enabled: false };
  let ownPort = 0;

  /** Host header must be a loopback name with this server's port (defeats DNS rebinding). */
  const hostAllowed = (header: string | undefined): boolean => {
    if (!header) return false;
    const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(header.toLowerCase());
    return m !== null && Number(m[2]) === ownPort;
  };

  /** An Origin header, when present, must be this server's own origin. */
  const originAllowed = (origin: string | undefined): boolean => {
    if (origin === undefined) return true;
    const m = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(origin.toLowerCase());
    return m !== null && Number(m[2]) === ownPort;
  };

  const streams = new Set<ServerResponse>();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://placeholder');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (!hostAllowed(req.headers.host)) return sendJson(res, 403, { error: 'forbidden-host' });
    if (!originAllowed(req.headers.origin)) return sendJson(res, 403, { error: 'forbidden-origin' });

    // --- static page ---
    const asset = STATIC_FILES[path];
    if (asset) {
      if (method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      try {
        const body = await readFile(join(staticDir, asset.file));
        res.writeHead(200, {
          ...SAFE_HEADERS,
          'Content-Type': asset.type,
          'Content-Length': body.length,
          ...(asset.file === 'index.html' ? { 'Content-Security-Policy': PAGE_CSP, 'X-Frame-Options': 'DENY' } : {}),
        });
        res.end(body);
      } catch {
        sendJson(res, 404, { error: 'not-found' });
      }
      return;
    }

    if (!path.startsWith('/api/')) return sendJson(res, 404, { error: 'not-found' });

    // --- identity auth endpoints (public; no bearer required) ---
    if (path.startsWith('/api/auth/')) {
      if (!authOptions.enabled) return sendJson(res, 404, { error: 'not-found' });
      if (!options.authRoutes) return sendJson(res, 500, { error: 'internal' });
      await options.authRoutes.handle(path, method, req, res);
      return;
    }

    // --- authenticate protected routes when identity is enabled ---
    let user: UserContext | undefined;
    if (authOptions.enabled) {
      try {
        const outcome = await authorizeRequest(req, authOptions);
        user = outcome.user;
      } catch (err) {
        if (err instanceof InvalidTokenError) return sendUnauthorized(res);
        throw err;
      }
    }

    // Audit attribution hook (task 5.2): emit a structured entry for each authenticated API request.
    // Uses a 'finish' listener so we capture the actual status code without threading it through
    // every response path.
    const audit = options.onAudit;
    if (audit && path.startsWith('/api/') && !path.startsWith('/api/auth/')) {
      res.once('finish', () => {
        audit({ timestamp: new Date().toISOString(), method, path, userId: user?.userId, statusCode: res.statusCode });
      });
    }

    // --- admin: bulk session revocation (task 5.3) ---
    if (path === '/api/sessions' && method === 'DELETE') {
      if (!options.revokeSessions) return sendJson(res, 404, { error: 'not-found' });
      const targetUserId = url.searchParams.get('userId');
      if (!targetUserId) return sendJson(res, 400, { error: 'userId-required' });
      try {
        const count = await options.revokeSessions(targetUserId);
        return sendJson(res, 200, { revoked: count });
      } catch {
        return sendJson(res, 500, { error: 'internal' });
      }
    }

    // --- reads ---
    if (path === '/api/events') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      res.writeHead(200, {
        ...SAFE_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive',
      });
      res.write('retry: 2000\n\n');
      streams.add(res);
      const send = (event: ServiceEvent): void => {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      const host = hostFor(user);
      const offHost = host.subscribe(send);
      // A page that connects after the conversation started still learns whether the browser tools are up.
      const status = host.toolsStatus?.();
      if (status) send({ type: 'tools-status', available: status.available, ...(status.message !== undefined ? { message: status.message } : {}) });
      // Proposals still waiting are shown to a page that connects late.
      for (const event of host.pendingApprovals?.() ?? []) send(event);
      const off = (): void => { offHost(); };
      const beat = setInterval(() => res.write(': ping\n\n'), options.heartbeatMs ?? 15_000);
      beat.unref();
      req.on('close', () => {
        clearInterval(beat);
        off();
        streams.delete(res);
      });
      return;
    }
    if (path === '/api/history') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'method-not-allowed' });
      const host = hostFor(user);
      return sendJson(res, 200, { messages: host.history(), running: host.state === 'running' });
    }

    // --- writes: JSON content type required (forces a CORS preflight for other sites) ---
    if (path === '/api/messages' || path === '/api/stop' || path === '/api/reset' || path === '/api/approvals') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'method-not-allowed' });
      if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
        return sendJson(res, 415, { error: 'json-required' });
      }
      let raw: string;
      try {
        raw = await readBody(req);
      } catch (err) {
        if (err instanceof BodyTooLarge) return sendJson(res, 413, { error: 'too-large' });
        return sendJson(res, 400, { error: 'bad-request' });
      }

      const host = hostFor(user);

      if (path === '/api/approvals') {
        // Your own conversation only: a proposal id from someone else's is simply not found.
        if (!host.decideApproval) return sendJson(res, 404, { error: 'not-found' });
        let id: unknown;
        let decision: unknown;
        try {
          const parsed: unknown = JSON.parse(raw);
          const o = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
          id = o['id'];
          decision = o['decision'];
        } catch {
          return sendJson(res, 400, { error: 'invalid-json' });
        }
        if (typeof id !== 'string' || (decision !== 'approve' && decision !== 'reject')) {
          return sendJson(res, 400, { error: 'id-and-decision-required' });
        }
        const decided = host.decideApproval(id, decision);
        if (decided === 'ok') return sendJson(res, 200, { ok: true });
        return decided === 'unknown' ? sendJson(res, 404, { error: 'unknown-proposal' }) : sendJson(res, 409, { error: 'already-decided' });
      }

      if (path === '/api/stop') {
        return sendJson(res, 200, { stopped: (await host.stop()) === 'stopped' });
      }
      if (path === '/api/reset') {
        const resetResult = host.reset();
        if (resetResult === 'ok') return sendJson(res, 200, { ok: true });
        return sendJson(res, 409, { error: 'busy' });
      }

      let message: unknown;
      try {
        const parsed: unknown = JSON.parse(raw);
        message = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>)['message'] : undefined;
      } catch {
        return sendJson(res, 400, { error: 'invalid-json' });
      }
      if (typeof message !== 'string') return sendJson(res, 400, { error: 'message-required' });
      const result = host.send(message, user?.userId);
      if (result.ok) return sendJson(res, 202, { ok: true });
      if (result.reason === 'model-busy') {
        return sendJson(res, 409, {
          error: 'model-busy',
          holder: { displayName: result.holder.displayName },
          message: `${result.holder.displayName} is using the local model right now. It can serve one person at a time, so please try again in a moment.`,
        });
      }
      return result.reason === 'busy' ? sendJson(res, 409, { error: 'busy' }) : sendJson(res, 400, { error: 'empty-message' });
    }

    sendJson(res, 404, { error: 'not-found' });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
      else res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, LOOPBACK, () => resolve());
  });
  ownPort = (server.address() as AddressInfo).port;

  return {
    server,
    port: ownPort,
    url: `http://${LOOPBACK}:${ownPort}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of streams) s.end();
        streams.clear();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
