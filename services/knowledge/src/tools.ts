/**
 * The MCP tools (spec knowledge-mcp). A thin adapter over the page store: validate input, call the
 * store as the token's user, map refusals to tool errors. No tool takes a user, a scope or a
 * database query, and every input schema is strict so a stray argument is rejected, not used.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { StoreError } from './errors.ts';
import type { PageStore } from './store.ts';

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

const ok = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
const fail = (message: string): ToolResult => ({ isError: true, content: [{ type: 'text', text: message }] });

const path = z.string().max(200).describe('Page path: lowercase segments of letters, digits, "-" and "_" separated by "/", without ".md" (for example "preferences/food").');

const readInput = z.object({ path }).strict();
const searchInput = z.object({
  query: z.string().min(1).max(500).describe('Words to look for in titles, descriptions, tags and page text.'),
  limit: z.number().int().min(1).max(50).optional().describe('Most results to return (default 10).'),
  include_deprecated: z.boolean().optional().describe('Also return deprecated pages (default false).'),
}).strict();
const listInput = z.object({
  prefix: z.string().max(200).optional().describe('Only pages whose path starts with this (for example "projects/").'),
  tag: z.string().max(60).optional().describe('Only pages with this tag.'),
  limit: z.number().int().min(1).max(500).optional().describe('Most pages to return (default 200).'),
}).strict();
const writeInput = z.object({
  path,
  type: z.string().min(1).max(60).describe('Kind of page, for example "Note", "Person", "Preference".'),
  title: z.string().min(1).max(200),
  body: z.string().max(70_000).describe('Markdown text. Link other pages with standard links such as [Anna](/people/anna.md).'),
  description: z.string().max(500).optional().describe('One-line summary.'),
  tags: z.array(z.string().max(60)).max(20).optional().describe('Lowercase tags (letters, digits, "-", "_", "/"); not only digits.'),
  status: z.enum(['draft', 'stable', 'deprecated']).optional().describe('Default "stable".'),
  stale_after: z.string().max(40).optional().describe('ISO 8601 time after which the content should be rechecked.'),
  sources: z.array(z.object({
    id: z.string().min(1).max(60),
    resource: z.string().max(500).optional(),
    title: z.string().max(200).optional(),
    author: z.string().max(100).optional(),
    last_modified: z.string().max(40).optional(),
  }).strict()).max(20).optional().describe('Where this came from.'),
  generated_by: z.string().max(100).optional().describe('Who wrote it, for example "pi/<model>". Defaults to "agent". Cannot claim a human author.'),
}).strict();

/** Registers the six page tools for one request, all acting as `userId`. */
export function registerKnowledgeTools(mcp: McpServer, store: PageStore, userId: string, log: (message: string) => void = () => {}): void {
  const caller = { userId };

  const run = async (fn: () => Promise<ToolResult>): Promise<ToolResult> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof StoreError) return fail(err.message);
      log(`knowledge tool failed: ${err instanceof Error ? err.message : String(err)}`);
      return fail('The knowledge service could not complete the request.');
    }
  };

  mcp.registerTool('kb_read', {
    description: 'Read one memory page by path: its text, fields and the pages it links to or is linked from. Looks at the user\'s own pages and the shared product pages.',
    inputSchema: readInput,
    annotations: { readOnlyHint: true },
  }, ({ path: p }) => run(async () => {
    const page = await store.read(caller, p);
    if (!page) return fail(`There is no page at "${p}".`);
    const links = await store.links(caller, p);
    return ok({ ...page, links: { outgoing: links?.outgoing ?? [], backlinks: links?.backlinks ?? [] } });
  }));

  mcp.registerTool('kb_search', {
    description: 'Search the user\'s memory and the shared product pages by words. Returns path, title, a snippet and status, best match first.',
    inputSchema: searchInput,
    annotations: { readOnlyHint: true },
  }, ({ query, limit, include_deprecated }) => run(async () =>
    ok(await store.search(caller, query, { ...(limit !== undefined ? { limit } : {}), ...(include_deprecated !== undefined ? { includeDeprecated: include_deprecated } : {}) }))));

  mcp.registerTool('kb_list', {
    description: 'List pages (path, title, type, tags, status, stale date) in the user\'s memory and the shared product pages, optionally under a path prefix or with a tag.',
    inputSchema: listInput,
    annotations: { readOnlyHint: true },
  }, ({ prefix, tag, limit }) => run(async () =>
    ok(await store.list(caller, { ...(prefix !== undefined ? { prefix } : {}), ...(tag !== undefined ? { tag } : {}), ...(limit !== undefined ? { limit } : {}) }))));

  mcp.registerTool('kb_write', {
    description: 'Create or replace a page in the user\'s own memory. Only do this when the user asked to save something or agreed to a suggestion.',
    inputSchema: writeInput,
  }, ({ generated_by, ...rest }) => run(async () => {
    if (generated_by !== undefined && /^human:/i.test(generated_by.trim())) {
      return fail('A page written through this tool cannot claim a human author; omit generated_by or name the agent.');
    }
    const page = await store.write(caller, { ...rest, generated: { by: generated_by?.trim() || 'agent' } });
    return ok({ saved: page.path, status: page.status, generated: page.generated });
  }));

  mcp.registerTool('kb_deprecate', {
    description: 'Mark one of the user\'s own pages as deprecated (kept, but hidden from searches by default). Writing the page again restores it.',
    inputSchema: readInput,
  }, ({ path: p }) => run(async () => {
    const page = await store.deprecate(caller, p);
    return page ? ok({ deprecated: page.path }) : fail(`You have no page at "${p}".`);
  }));

  mcp.registerTool('kb_delete', {
    description: 'Permanently delete one of the user\'s own pages. It cannot be restored.',
    inputSchema: readInput,
    annotations: { destructiveHint: true },
  }, ({ path: p }) => run(async () => ((await store.delete(caller, p)) ? ok({ deleted: p }) : fail(`You have no page at "${p}".`))));
}
