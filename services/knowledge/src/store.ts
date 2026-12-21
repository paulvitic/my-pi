/**
 * The page store: per-user pages in Neo4j (spec knowledge-store, ADR 010).
 *
 * Every query in the service is built here (and the schema in schema.ts). Callers pass values only,
 * and every query is bound to the calling user, so a caller cannot widen one. Another user's pages
 * are never matched; product pages are readable by everyone and writable only through
 * `ProductAdmin`, which is not reachable from the tools.
 */
import neo4j, { type Driver, type ManagedTransaction } from 'neo4j-driver';
import { StoreError } from './errors.ts';
import { FULLTEXT_INDEX } from './schema.ts';
import { isValidPath, validatePage, type Page, type PageInput, type PageScope, type PageSource, type PageStatus, type ValidPage } from './page.ts';

/** The authenticated user an operation is for. */
export interface Caller {
  readonly userId: string;
}

export interface SearchOptions {
  /** Default 10, at most 50. */
  readonly limit?: number;
  readonly includeDeprecated?: boolean;
}

export interface SearchHit {
  readonly path: string;
  readonly scope: PageScope;
  readonly title: string;
  readonly description?: string;
  readonly snippet: string;
  readonly status: PageStatus;
  readonly tags: readonly string[];
  readonly score: number;
}

export interface ListOptions {
  readonly prefix?: string;
  readonly tag?: string;
  /** Default 200, at most 500. */
  readonly limit?: number;
}

export interface PageSummary {
  readonly path: string;
  readonly scope: PageScope;
  readonly title: string;
  readonly type: string;
  readonly tags: readonly string[];
  readonly status: PageStatus;
  readonly stale_after?: string;
  readonly generated_at: string;
}

export interface PageLinks {
  readonly path: string;
  readonly outgoing: ReadonlyArray<{ readonly path: string; readonly resolved: boolean; readonly title?: string; readonly scope?: PageScope }>;
  readonly backlinks: ReadonlyArray<{ readonly path: string; readonly title: string; readonly scope: PageScope }>;
}

/** Operations that name a scope other than the caller's own are refused for `product`. */
export interface ScopeOption {
  readonly scope?: PageScope;
}

export interface StoreOptions {
  /** Replaces the clock (tests). */
  readonly now?: () => Date;
}

const SEARCH_MAX = 50;
const SEARCH_DEFAULT = 10;
const LIST_MAX = 500;
const LIST_DEFAULT = 200;
/** Full-text hits are filtered by scope after the index lookup, so fetch a wider window than the limit. */
const SEARCH_WINDOW = 500;

type Props = Record<string, unknown>;

function requireCaller(caller: Caller | undefined): string {
  const id = caller?.userId;
  if (typeof id !== 'string' || id.trim() === '' || id.length > 200 || /[\r\n]/.test(id)) {
    throw new StoreError('caller', 'an operation needs the calling user');
  }
  return id;
}

function requireUserScope(option: ScopeOption | undefined): void {
  if (option?.scope === 'product') throw new StoreError('forbidden', 'product pages cannot be changed here');
}

function requirePath(path: unknown): string {
  if (!isValidPath(path)) throw new StoreError('invalid', `invalid path "${String(path)}"`);
  return path;
}

const keyOf = (scope: PageScope, userId: string | null, path: string): string => `${scope}:${userId ?? '-'}:${path}`;

/** Escape Lucene query syntax so the text is searched as plain terms. */
export function lucenePlain(query: string): string {
  return query
    .split(/\s+/)
    .map((t) => t.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').trim())
    .flatMap((t) => t.split(/\s+/))
    .filter((t) => t !== '' && !/^(and|or|not)$/i.test(t))
    .join(' ');
}

function snippetOf(body: string, query: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  const lower = flat.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const i = lower.indexOf(term);
    if (i !== -1 && (at === -1 || i < at)) at = i;
  }
  if (at === -1) return flat.slice(0, 160);
  const from = Math.max(0, at - 70);
  const to = Math.min(flat.length, at + 90);
  return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toPage(p: Props): Page {
  return {
    path: p['path'] as string,
    scope: p['scope'] as PageScope,
    type: p['type'] as string,
    title: p['title'] as string,
    ...(typeof p['description'] === 'string' ? { description: p['description'] } : {}),
    tags: (p['tags'] as string[] | undefined) ?? [],
    status: p['status'] as PageStatus,
    generated: { ...(typeof p['generatedBy'] === 'string' ? { by: p['generatedBy'] } : {}), at: p['generatedAt'] as string },
    ...(typeof p['verified'] === 'string' ? { verified: parseJson<unknown>(p['verified'], undefined) } : {}),
    ...(typeof p['staleAfter'] === 'string' ? { stale_after: p['staleAfter'] } : {}),
    sources: parseJson<PageSource[]>(p['sources'], []),
    body: (p['body'] as string | undefined) ?? '',
  };
}

function toSummary(p: Props): PageSummary {
  return {
    path: p['path'] as string,
    scope: p['scope'] as PageScope,
    title: p['title'] as string,
    type: p['type'] as string,
    tags: (p['tags'] as string[] | undefined) ?? [],
    status: p['status'] as PageStatus,
    ...(typeof p['staleAfter'] === 'string' ? { stale_after: p['staleAfter'] } : {}),
    generated_at: p['generatedAt'] as string,
  };
}

/**
 * Point the links of the page `key` at the pages that exist now (its own pages first, then product
 * pages), and every page of `owner` (or of anyone, when null) that links to `path` likewise.
 */
async function relink(tx: ManagedTransaction, key: string | null, path: string, owner: string | null): Promise<void> {
  if (key !== null) {
    await tx.run(
      `MATCH (x:Page {key: $key})
       OPTIONAL MATCH (x)-[old:LINKS_TO]->()
       DELETE old
       WITH DISTINCT x
       UNWIND x.links AS lp
       CALL (x, lp) {
         MATCH (t:Page {path: lp}) WHERE t.scope = 'product' OR t.userId = x.userId
         RETURN t ORDER BY t.scope = 'user' DESC LIMIT 1
       }
       MERGE (x)-[:LINKS_TO]->(t)`,
      { key },
    );
  }
  await tx.run(
    `MATCH (y:Page) WHERE $path IN y.links AND ($owner IS NULL OR y.userId = $owner)
     OPTIONAL MATCH (y)-[old:LINKS_TO]->(o:Page) WHERE o.path = $path
     DELETE old
     WITH DISTINCT y
     CALL (y) {
       MATCH (t:Page {path: $path}) WHERE t.scope = 'product' OR t.userId = y.userId
       RETURN t ORDER BY t.scope = 'user' DESC LIMIT 1
     }
     MERGE (y)-[:LINKS_TO]->(t)`,
    { path, owner },
  );
}

async function upsert(driver: Driver, scope: PageScope, userId: string | null, page: ValidPage, now: string): Promise<Page> {
  const key = keyOf(scope, userId, page.path);
  const session = driver.session();
  try {
    return await session.executeWrite(async (tx) => {
      const res = await tx.run(
        `MERGE (p:Page {key: $key})
         ON CREATE SET p.scope = $scope, p.userId = $userId, p.path = $path
         SET p.type = $type, p.title = $title, p.description = $description, p.tags = $tags,
             p.status = $status, p.generatedBy = $generatedBy, p.generatedAt = $now,
             p.verified = $verified, p.staleAfter = $staleAfter, p.sources = $sources,
             p.body = $body, p.links = $links
         RETURN p`,
        { key, scope, userId, path: page.path, type: page.type, title: page.title, description: page.description, tags: [...page.tags], status: page.status, generatedBy: page.generatedBy, now, verified: page.verified, staleAfter: page.staleAfter, sources: page.sources, body: page.body, links: [...page.links] },
      );
      await relink(tx, key, page.path, scope === 'user' ? userId : null);
      return toPage(res.records[0]?.get('p').properties as Props);
    });
  } finally {
    await session.close();
  }
}

export class PageStore {
  readonly #driver: Driver;
  readonly #now: () => Date;

  constructor(driver: Driver, options: StoreOptions = {}) {
    this.#driver = driver;
    this.#now = options.now ?? (() => new Date());
  }

  /** Create or replace the caller's page at `input.path`. Returns the stored page. */
  async write(caller: Caller, input: PageInput, option?: ScopeOption): Promise<Page> {
    const userId = requireCaller(caller);
    requireUserScope(option);
    return upsert(this.#driver, 'user', userId, validatePage(input), this.#now().toISOString());
  }

  /** The caller's page at `path`, else the product page at that path; null when neither exists. */
  async read(caller: Caller, path: string): Promise<Page | null> {
    const userId = requireCaller(caller);
    requirePath(path);
    const session = this.#driver.session();
    try {
      const res = await session.executeRead((tx) =>
        tx.run(
          `MATCH (p:Page {path: $path}) WHERE p.scope = 'product' OR p.userId = $userId
           RETURN p ORDER BY p.scope = 'user' DESC LIMIT 1`,
          { path, userId },
        ),
      );
      const node = res.records[0]?.get('p');
      return node ? toPage(node.properties as Props) : null;
    } finally {
      await session.close();
    }
  }

  /** Pages the caller can see under an optional prefix and tag, ordered by path. */
  async list(caller: Caller, options: ListOptions = {}): Promise<PageSummary[]> {
    const userId = requireCaller(caller);
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? LIST_DEFAULT), 1), LIST_MAX);
    const session = this.#driver.session();
    try {
      const res = await session.executeRead((tx) =>
        tx.run(
          `MATCH (p:Page) WHERE (p.scope = 'product' OR p.userId = $userId)
             AND ($prefix IS NULL OR p.path STARTS WITH $prefix)
             AND ($tag IS NULL OR $tag IN p.tags)
           RETURN p ORDER BY p.path, p.scope LIMIT $limit`,
          { userId, prefix: options.prefix ?? null, tag: options.tag ?? null, limit: neo4j.int(limit) },
        ),
      );
      return res.records.map((r) => toSummary(r.get('p').properties as Props));
    } finally {
      await session.close();
    }
  }

  /** Full-text search over title, description, tags and body of the pages the caller can see. */
  async search(caller: Caller, query: string, options: SearchOptions = {}): Promise<SearchHit[]> {
    const userId = requireCaller(caller);
    const plain = lucenePlain(String(query ?? ''));
    if (plain === '') return [];
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? SEARCH_DEFAULT), 1), SEARCH_MAX);
    const session = this.#driver.session();
    try {
      const res = await session.executeRead((tx) =>
        tx.run(
          `CALL db.index.fulltext.queryNodes($index, $query, {limit: $window}) YIELD node, score
           WHERE (node.scope = 'product' OR node.userId = $userId)
             AND ($includeDeprecated OR node.status <> 'deprecated')
           RETURN node AS p, score ORDER BY score DESC LIMIT $limit`,
          { index: FULLTEXT_INDEX, query: plain, window: neo4j.int(SEARCH_WINDOW), userId, includeDeprecated: options.includeDeprecated === true, limit: neo4j.int(limit) },
        ),
      );
      return res.records.map((r) => {
        const p = r.get('p').properties as Props;
        return {
          path: p['path'] as string,
          scope: p['scope'] as PageScope,
          title: p['title'] as string,
          ...(typeof p['description'] === 'string' ? { description: p['description'] } : {}),
          snippet: snippetOf((p['body'] as string | undefined) ?? '', plain),
          status: p['status'] as PageStatus,
          tags: (p['tags'] as string[] | undefined) ?? [],
          score: r.get('score') as number,
        };
      });
    } finally {
      await session.close();
    }
  }

  /** Links out of and into the page the caller sees at `path`; null when there is no such page. */
  async links(caller: Caller, path: string): Promise<PageLinks | null> {
    const userId = requireCaller(caller);
    requirePath(path);
    const session = this.#driver.session();
    try {
      const res = await session.executeRead(async (tx) => {
        const head = await tx.run(
          `MATCH (p:Page {path: $path}) WHERE p.scope = 'product' OR p.userId = $userId
           WITH p ORDER BY p.scope = 'user' DESC LIMIT 1
           OPTIONAL MATCH (p)-[:LINKS_TO]->(t:Page)
           RETURN p.links AS links, collect(t {.path, .title, .scope}) AS targets`,
          { path, userId },
        );
        const row = head.records[0];
        if (!row || row.get('links') === null) {
          const exists = await tx.run(`MATCH (p:Page {path: $path}) WHERE p.scope = 'product' OR p.userId = $userId RETURN count(p) AS n`, { path, userId });
          if (neo4j.integer.toNumber(exists.records[0]?.get('n')) === 0) return null;
        }
        const back = await tx.run(
          `MATCH (p:Page {path: $path}) WHERE p.scope = 'product' OR p.userId = $userId
           WITH p ORDER BY p.scope = 'user' DESC LIMIT 1
           MATCH (y:Page)-[:LINKS_TO]->(p) WHERE y.scope = 'product' OR y.userId = $userId
           RETURN y.path AS path, y.title AS title, y.scope AS scope ORDER BY y.path`,
          { path, userId },
        );
        return { row, back };
      });
      if (res === null) return null;
      const links = ((res.row?.get('links') as string[] | null) ?? []);
      const targets = (res.row?.get('targets') as Array<{ path: string; title: string; scope: PageScope }> | undefined) ?? [];
      const byPath = new Map(targets.map((t) => [t.path, t]));
      return {
        path,
        outgoing: links.map((lp) => {
          const t = byPath.get(lp);
          return t ? { path: lp, resolved: true, title: t.title, scope: t.scope } : { path: lp, resolved: false };
        }),
        backlinks: res.back.records.map((r) => ({ path: r.get('path') as string, title: r.get('title') as string, scope: r.get('scope') as PageScope })),
      };
    } finally {
      await session.close();
    }
  }

  /** Mark the caller's page deprecated, keeping its content and links. Null when it does not exist. */
  async deprecate(caller: Caller, path: string, option?: ScopeOption): Promise<Page | null> {
    const userId = requireCaller(caller);
    requireUserScope(option);
    requirePath(path);
    const session = this.#driver.session();
    try {
      const res = await session.executeWrite((tx) =>
        tx.run(`MATCH (p:Page {key: $key}) SET p.status = 'deprecated' RETURN p`, { key: keyOf('user', userId, path) }),
      );
      const node = res.records[0]?.get('p');
      return node ? toPage(node.properties as Props) : null;
    } finally {
      await session.close();
    }
  }

  /** Delete the caller's page; links that pointed at it become unresolved. False when it did not exist. */
  async delete(caller: Caller, path: string, option?: ScopeOption): Promise<boolean> {
    const userId = requireCaller(caller);
    requireUserScope(option);
    requirePath(path);
    const session = this.#driver.session();
    try {
      return await session.executeWrite(async (tx) => {
        const res = await tx.run(`MATCH (p:Page {key: $key}) DETACH DELETE p RETURN 1 AS deleted`, { key: keyOf('user', userId, path) });
        if (res.records.length === 0) return false;
        await relink(tx, null, path, userId);
        return true;
      });
    } finally {
      await session.close();
    }
  }
}

/**
 * The only way to change product pages. Used by the seeder (a later change); not reachable from
 * the tools, which only receive a `PageStore`.
 */
export class ProductAdmin {
  readonly #driver: Driver;
  readonly #now: () => Date;

  constructor(driver: Driver, options: StoreOptions = {}) {
    this.#driver = driver;
    this.#now = options.now ?? (() => new Date());
  }

  async write(input: PageInput): Promise<Page> {
    return upsert(this.#driver, 'product', null, validatePage(input), this.#now().toISOString());
  }

  async delete(path: string): Promise<boolean> {
    requirePath(path);
    const session = this.#driver.session();
    try {
      return await session.executeWrite(async (tx) => {
        const res = await tx.run(`MATCH (p:Page {key: $key}) DETACH DELETE p RETURN 1 AS deleted`, { key: keyOf('product', null, path) });
        if (res.records.length === 0) return false;
        await relink(tx, null, path, null);
        return true;
      });
    } finally {
      await session.close();
    }
  }
}
