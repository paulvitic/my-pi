/**
 * Pages: the OKF concept as stored (spec knowledge-store). Pure functions: validation and link
 * extraction. Nothing here touches the database.
 */
import { posix } from 'node:path';
import { StoreError } from './errors.ts';

export type PageStatus = 'draft' | 'stable' | 'deprecated';
export type PageScope = 'user' | 'product';

export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_PATH_LENGTH = 200;
export const MAX_TAGS = 20;

/** One OKF source entry (frontmatter `sources`). */
export interface PageSource {
  readonly id: string;
  readonly resource?: string;
  readonly title?: string;
  readonly author?: string;
  readonly last_modified?: string;
}

/** What a caller supplies to create or replace a page. */
export interface PageInput {
  /** Concept id: lowercase segments of letters, digits, `-` and `_`, separated by `/`; no `.md`. */
  readonly path: string;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  /** Default `stable`. */
  readonly status?: PageStatus;
  /** Who wrote it (OKF actor convention); the time is always set by the store. */
  readonly generated?: { readonly by?: string };
  /** OKF `verified`: one confirmation or a list of them; stored as given. */
  readonly verified?: unknown;
  /** ISO 8601 instant after which the content is stale. */
  readonly stale_after?: string;
  readonly sources?: readonly PageSource[];
}

/** A page as returned by the store. */
export interface Page {
  readonly path: string;
  readonly scope: PageScope;
  readonly type: string;
  readonly title: string;
  readonly description?: string;
  readonly tags: readonly string[];
  readonly status: PageStatus;
  readonly generated: { readonly by?: string; readonly at: string };
  readonly verified?: unknown;
  readonly stale_after?: string;
  readonly sources: readonly PageSource[];
  readonly body: string;
}

const PATH_RE = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/;
const TAG_RE = /^[a-z0-9][a-z0-9_/-]*$/;
const STATUSES: readonly string[] = ['draft', 'stable', 'deprecated'];

export function isValidPath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= MAX_PATH_LENGTH && PATH_RE.test(path);
}

const invalid = (message: string): never => {
  throw new StoreError('invalid', message);
};

/** A page after validation, with defaults applied and links extracted. */
export interface ValidPage {
  readonly path: string;
  readonly type: string;
  readonly title: string;
  readonly body: string;
  readonly description: string | null;
  readonly tags: readonly string[];
  readonly status: PageStatus;
  readonly generatedBy: string | null;
  readonly verified: string | null;
  readonly staleAfter: string | null;
  readonly sources: string;
  /** Paths this page links to (other pages), without duplicates or itself. */
  readonly links: readonly string[];
}

/** Checks a page and applies defaults. Throws `StoreError('invalid', reason)`. */
export function validatePage(input: PageInput): ValidPage {
  if (typeof input !== 'object' || input === null) invalid('the page must be an object');
  if (!isValidPath(input.path)) {
    invalid(`invalid path "${String(input.path)}": use lowercase letters, digits, "-" and "_" in segments separated by "/", without ".md" (at most ${MAX_PATH_LENGTH} characters)`);
  }
  if (typeof input.type !== 'string' || input.type.trim() === '') invalid('a page needs a type');
  if (typeof input.title !== 'string' || input.title.trim() === '') invalid('a page needs a title');
  if (input.title.length > MAX_TITLE_LENGTH) invalid(`the title is longer than ${MAX_TITLE_LENGTH} characters`);
  if (typeof input.body !== 'string') invalid('a page needs a body (it may be empty)');
  if (Buffer.byteLength(input.body, 'utf8') > MAX_BODY_BYTES) invalid(`the body is larger than ${MAX_BODY_BYTES / 1024} KB`);
  if (input.description !== undefined) {
    if (typeof input.description !== 'string') invalid('the description must be text');
    if (input.description.length > MAX_DESCRIPTION_LENGTH) invalid(`the description is longer than ${MAX_DESCRIPTION_LENGTH} characters`);
  }
  const status = input.status ?? 'stable';
  if (!STATUSES.includes(status)) invalid(`status must be one of ${STATUSES.join(', ')}`);
  const tags = [...new Set(input.tags ?? [])];
  if (tags.length > MAX_TAGS) invalid(`at most ${MAX_TAGS} tags`);
  for (const tag of tags) {
    if (typeof tag !== 'string' || !TAG_RE.test(tag) || /^[0-9]+$/.test(tag)) {
      invalid(`invalid tag "${String(tag)}": use lowercase letters, digits, "-", "_" or "/", and not only digits`);
    }
  }
  if (input.stale_after !== undefined && (typeof input.stale_after !== 'string' || Number.isNaN(Date.parse(input.stale_after)))) {
    invalid('stale_after must be an ISO 8601 date-time');
  }
  const sources = input.sources ?? [];
  if (!Array.isArray(sources) || sources.some((s) => typeof s !== 'object' || s === null || typeof s.id !== 'string' || s.id === '')) {
    invalid('each source needs an id');
  }
  const generatedBy = input.generated?.by;
  if (generatedBy !== undefined && typeof generatedBy !== 'string') invalid('generated.by must be text');
  return {
    path: input.path,
    type: input.type.trim(),
    title: input.title.trim(),
    body: input.body,
    description: input.description ?? null,
    tags,
    status,
    generatedBy: generatedBy ?? null,
    verified: input.verified === undefined ? null : JSON.stringify(input.verified),
    staleAfter: input.stale_after ?? null,
    sources: JSON.stringify(sources),
    links: extractLinks(input.body, input.path),
  };
}

/**
 * Pages a markdown body links to: standard links `[text](/a/b.md)` or relative `(../a/b.md)`
 * whose target is a `.md` path. Images, external URLs, anchors and links inside code are ignored.
 */
export function extractLinks(body: string, fromPath: string): string[] {
  const text = body.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const dir = posix.dirname(`/${fromPath}`);
  const found = new Set<string>();
  const re = /(!?)\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    if (m[1] === '!') continue;
    let target = m[2] as string;
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#') || target.startsWith('//')) continue;
    target = target.split('#')[0]?.split('?')[0] ?? '';
    if (!target.endsWith('.md')) continue;
    // Resolve without clamping at the root: a link that climbs out of the page tree is not a page link.
    const relative = target.startsWith('/') ? posix.normalize(target.slice(1)) : posix.normalize(posix.join(dir.slice(1), target));
    const climbs = relative === '..' || relative.startsWith('../');
    if (climbs || (target.startsWith('/') && target.split('/').includes('..'))) continue;
    const absolute = `/${relative}`;
    const path = absolute.slice(1, -'.md'.length);
    if (path !== fromPath && isValidPath(path)) found.add(path);
  }
  return [...found];
}
