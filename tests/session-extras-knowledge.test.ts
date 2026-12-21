/**
 * Spec user-memory and session-extras (identity token): the knowledge service reached through session
 * extras. The first groups need no database; the end-to-end group needs Neo4j and Postgres.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyToken } from '../packages/service-token/src/index.ts';
import { ApprovalBroker } from '../services/agent-session/src/session-extras/approval-broker.ts';
import { createApprovalHook, MAX_DETAILS_CHARS, renderApprovalDetails } from '../services/agent-session/src/session-extras/approval-hook.ts';
import { buildSessionExtrasConfig, loadSessionExtrasConfig, RegistryConfigError } from '../services/agent-session/src/session-extras/registry.ts';
import { createSessionExtras, IDENTITY_EXPIRED_MESSAGE, looksLikeRejectedToken } from '../services/agent-session/src/session-extras/session-extras.ts';
import { mkTmp } from './helpers/agent-session-env.ts';

const SECRET = 'k'.repeat(40);
const SHIPPED = join(import.meta.dirname, '..', 'services', 'agent-session', 'session-extras.config.yaml');
const svc = (extra: Record<string, unknown> = {}): unknown => ({ name: 'knowledge', url: 'http://127.0.0.1:8790/mcp', ...extra });
const build = (services: unknown[], env: Record<string, string | undefined> = {}) => buildSessionExtrasConfig({ services }, '.', env);

function writeConfig(text: string): string {
  const path = join(mkTmp('ke-cfg-'), 'session-extras.config.yaml');
  writeFileSync(path, text);
  return path;
}
const KNOWLEDGE_YAML = `services:
  - name: knowledge
    urlEnv: KNOWLEDGE_URL
    identityToken: { audience: knowledge, secretEnv: KNOWLEDGE_TOKEN_SECRET }
    readOnlyTools: [kb_read]
`;

// ---------------------------------------------------------------- configuration

describe('configuration of a service that gets the owner\'s identity', () => {
  test('identityToken is parsed; the secret is named by variable, never given', () => {
    const [s] = build([svc({ identityToken: { audience: 'knowledge', secretEnv: 'KNOWLEDGE_TOKEN_SECRET', ttlMs: 60000 } })]).services;
    assert.deepEqual(s?.identityToken, { audience: 'knowledge', secretEnv: 'KNOWLEDGE_TOKEN_SECRET', ttlMs: 60000 });
    for (const bad of [
      { audience: 'k', secretEnv: 'actual-secret-value-here' },
      { audience: 'k', secretEnv: 'lowercase' },
      { audience: '', secretEnv: 'X' },
      { audience: 'k', secretEnv: 'X', ttlMs: 0 },
      'knowledge',
    ]) {
      assert.throws(() => build([svc({ identityToken: bad })]), RegistryConfigError, JSON.stringify(bad));
    }
  });

  test('identityToken and credentialType cannot be combined', () => {
    assert.throws(() => build([svc({ credentialType: 'github_pat', identityToken: { audience: 'k', secretEnv: 'X' } })]), /either "credentialType" or "identityToken"/);
  });

  test('urlEnv: set means configured, unset means not configured (no error), and url plus urlEnv is refused', () => {
    const raw = { name: 'knowledge', urlEnv: 'KNOWLEDGE_URL' };
    const on = build([raw], { KNOWLEDGE_URL: 'http://127.0.0.1:8790/mcp' });
    assert.equal(on.services[0]?.url, 'http://127.0.0.1:8790/mcp');
    assert.deepEqual(on.notConfigured, []);
    const off = build([raw], {});
    assert.deepEqual(off.services, []);
    assert.deepEqual(off.notConfigured, ['knowledge']);
    assert.deepEqual(build([raw], { KNOWLEDGE_URL: '' }).notConfigured, ['knowledge']);
    assert.throws(() => build([{ ...raw, url: 'http://x/mcp' }]), /either "url" or "urlEnv"/);
    assert.throws(() => build([{ name: 'k', urlEnv: 'not-an-env-name' }]), /NAME of an environment variable/);
    assert.throws(() => build([raw], { KNOWLEDGE_URL: 'not a url' }), /valid http/);
  });

  test('the shipped config offers memory only when KNOWLEDGE_URL is set, reads are free, everything else is gated', () => {
    const off = loadSessionExtrasConfig(SHIPPED, {});
    assert.deepEqual(off.services, []);
    const on = loadSessionExtrasConfig(SHIPPED, { KNOWLEDGE_URL: 'http://127.0.0.1:8790/mcp' });
    const k = on.services[0];
    assert.equal(k?.name, 'knowledge');
    assert.deepEqual(k?.readOnlyTools, ['kb_read', 'kb_search', 'kb_list']);
    assert.deepEqual(Object.keys(k?.approvals ?? {}).sort(), ['kb_delete', 'kb_deprecate', 'kb_write']);
    assert.match(k?.approvals['kb_write']?.details ?? '', /\{body\}/);
    assert.match(k?.approvals['kb_delete']?.hint ?? '', /cannot be restored/);
  });
});

// ---------------------------------------------------------------- the token

describe('the owner\'s identity token', () => {
  const env = { KNOWLEDGE_URL: 'http://127.0.0.1:8790/mcp', KNOWLEDGE_TOKEN_SECRET: SECRET };
  const make = (over: Partial<Parameters<typeof createSessionExtras>[0]> & { yaml?: string } = {}) => {
    const warnings: string[] = [];
    const { yaml, ...rest } = over;
    const run = createSessionExtras({
      configPath: writeConfig(yaml ?? KNOWLEDGE_YAML), getUserId: () => 'user-a', env, probe: async () => true, onWarning: (m) => warnings.push(m), ...rest,
    });
    return { run, warnings };
  };

  test('a conversation for user A sends a valid token naming A', async () => {
    const { run, warnings } = make();
    const extras = await run();
    const server = extras.mcpServers?.[0];
    assert.equal(server?.name, 'knowledge');
    const header = (server as { headers?: Record<string, string> }).headers?.['Authorization'] ?? '';
    assert.match(header, /^Bearer /);
    const claims = await verifyToken(header.slice('Bearer '.length), { secret: SECRET, aud: 'knowledge' });
    assert.equal(claims.sub, 'user-a');
    assert.equal(claims.exp - claims.iat, 8 * 3600);
    assert.deepEqual(extras.toolPatterns, ['mcp__knowledge__*']);
    assert.deepEqual(warnings, []);
  });

  test('each user gets a token for themselves', async () => {
    const tokens: string[] = [];
    for (const id of ['user-a', 'user-b']) {
      const extras = await make({ getUserId: () => id }).run();
      const h = (extras.mcpServers?.[0] as { headers: Record<string, string> }).headers['Authorization']!;
      tokens.push((await verifyToken(h.slice(7), { secret: SECRET, aud: 'knowledge' })).sub);
    }
    assert.deepEqual(tokens, ['user-a', 'user-b']);
  });

  test('the configured lifetime is used', async () => {
    const yaml = KNOWLEDGE_YAML.replace('secretEnv: KNOWLEDGE_TOKEN_SECRET }', 'secretEnv: KNOWLEDGE_TOKEN_SECRET, ttlMs: 120000 }');
    const extras = await make({ yaml, now: () => new Date('2026-01-01T00:00:00Z') }).run();
    const h = (extras.mcpServers?.[0] as { headers: Record<string, string> }).headers['Authorization']!;
    const claims = await verifyToken(h.slice(7), { secret: SECRET, aud: 'knowledge', now: new Date('2026-01-01T00:00:00Z') });
    assert.equal(claims.exp - claims.iat, 120);
  });

  test('no signed-in user: the service is left out and the operator is told why', async () => {
    const { run, warnings } = make({ getUserId: () => null });
    const extras = await run();
    assert.equal(extras.mcpServers, undefined);
    assert.deepEqual(extras.toolPatterns, []);
    assert.match(warnings.join('\n'), /no user is signed in.*left out of this conversation/);
  });

  test('missing or short secret: left out with a reason that names the setting', async () => {
    for (const secret of [undefined, '', 'short']) {
      const { run, warnings } = make({ env: { ...env, KNOWLEDGE_TOKEN_SECRET: secret } });
      const extras = await run();
      assert.equal(extras.mcpServers, undefined, String(secret));
      assert.match(warnings.join('\n'), /KNOWLEDGE_TOKEN_SECRET|identity token/, String(secret));
    }
  });

  test('without KNOWLEDGE_URL memory is simply not offered, with no warning', async () => {
    const { run, warnings } = make({ env: {} });
    const extras = await run();
    assert.equal(extras.mcpServers, undefined);
    assert.deepEqual(warnings, []);
  });

  test('an unreachable service is a warning, and the tools are still offered', async () => {
    const { run, warnings } = make({ probe: async () => false });
    const extras = await run();
    assert.equal(extras.mcpServers?.length, 1);
    await new Promise((r) => setTimeout(r, 20));
    assert.match(warnings.join('\n'), /not reachable for: knowledge/);
  });
});

// ---------------------------------------------------------------- the card

describe('the approval card shows what will be saved', () => {
  const approval = { description: 'Save the page {path}: {title}', details: 'Path: {path}\nTitle: {title}\n\n{body}', hint: 'h' };

  test('details are the template with the arguments in full, not shortened', () => {
    const body = `line one\n${'long text '.repeat(500)}\nlast line`;
    const text = renderApprovalDetails(approval, { path: 'a/b', title: 'T', body });
    assert.equal(text, `Path: a/b\nTitle: T\n\n${body}`);
    assert.ok((text ?? '').length > 4000);
  });

  test('a tool without details has none; a missing argument stays visible; huge text is capped', () => {
    assert.equal(renderApprovalDetails({ description: 'd' }, {}), undefined);
    assert.equal(renderApprovalDetails({ details: 'x {nope}' }, {}), 'x {nope}');
    const capped = renderApprovalDetails({ details: '{body}' }, { body: 'y'.repeat(MAX_DETAILS_CHARS + 500) }) ?? '';
    assert.equal(capped.length, MAX_DETAILS_CHARS + 1);
  });

  test('the proposal the owner sees carries the full text, and the description stays short', async () => {
    const broker = new ApprovalBroker();
    const seen: Array<{ description: string; details?: string; hint?: string }> = [];
    broker.subscribe((e) => {
      if (e.type === 'requested') {
        seen.push(e.proposal);
        broker.decide(e.proposal.id, 'approve');
      }
    });
    const hook = createApprovalHook({ gate: () => ({ label: 'knowledge: kb_write', approval }), approvals: broker });
    const body = 'B'.repeat(3000);
    const result = await hook({ toolName: 'mcp__knowledge__kb_write', input: { path: 'p/q', title: 'Title', body } });
    assert.equal(result, undefined, 'approved: the call goes ahead');
    assert.equal(seen[0]?.description, 'Save the page p/q: Title');
    assert.equal(seen[0]?.details, `Path: p/q\nTitle: Title\n\n${body}`);
    assert.equal(seen[0]?.hint, 'h');
  });

  test('rejected: the tool does not run and the agent is told not to retry', async () => {
    const broker = new ApprovalBroker();
    broker.subscribe((e) => { if (e.type === 'requested') broker.decide(e.proposal.id, 'reject'); });
    const hook = createApprovalHook({ gate: () => ({ label: 'knowledge: kb_write', approval }), approvals: broker });
    const result = await hook({ toolName: 'mcp__knowledge__kb_write', input: { path: 'p', title: 't', body: 'b' } });
    assert.equal(result?.block, true);
    assert.match(result?.reason ?? '', /rejected this action.*Do not try it again/);
  });
});

// ---------------------------------------------------------------- an expired token

describe('a service that rejects the conversation\'s token', () => {
  test('the agent is told plainly that a new chat is needed', async () => {
    const extras = await createSessionExtras({
      configPath: writeConfig(KNOWLEDGE_YAML), getUserId: () => 'u', env: { KNOWLEDGE_URL: 'http://127.0.0.1:8790/mcp', KNOWLEDGE_TOKEN_SECRET: SECRET }, probe: async () => true,
    })();
    const handlers: Array<(e: any) => unknown> = [];
    (extras.extensionFactories?.[0] as unknown as (pi: unknown) => void)({ registerTool() {}, on(event: string, h: (e: unknown) => unknown) { if (event === 'tool_result') handlers.push(h as (e: any) => unknown); } });
    assert.equal(handlers.length, 1);
    const text = (t: string) => [{ type: 'text', text: t }];
    const run = (toolName: string, isError: boolean, t: string) => handlers[0]!({ toolName, isError, content: text(t) });
    assert.deepEqual(run('mcp__knowledge__kb_read', true, 'MCP error: HTTP 401 Unauthorized'), { content: text(IDENTITY_EXPIRED_MESSAGE) });
    assert.equal(run('mcp__knowledge__kb_read', true, 'There is no page at "x".'), undefined, 'other errors are untouched');
    assert.equal(run('mcp__knowledge__kb_read', false, '401 appears in an ordinary result'), undefined);
    assert.equal(run('mcp__other__tool', true, 'HTTP 401'), undefined, 'only services configured for tokens');
    assert.match(IDENTITY_EXPIRED_MESSAGE, /start a new chat/);
    assert.deepEqual(run('mcp__knowledge__kb_read', true, 'MCP server requires authentication'), { content: text(IDENTITY_EXPIRED_MESSAGE) }, "Pi's own wording of a 401");
    assert.equal(looksLikeRejectedToken('Unauthorized'), true);
    assert.equal(looksLikeRejectedToken('page 4012 not found'), false);
  });
});
