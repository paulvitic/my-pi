/** Spec knowledge-store. Database tests run only with NEO4J_URL set (docker compose -f docker-compose.dev.yml up -d neo4j). */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDriver, ensureSchema, extractLinks, lucenePlain, PageStore, ProductAdmin, StoreError, validatePage, type Driver, type PageInput } from '../services/knowledge/src/index.ts';

const url = process.env['NEO4J_URL'];
const skip = url ? false : 'NEO4J_URL is not set; start Neo4j with `docker compose -f docker-compose.dev.yml up -d neo4j` and set NEO4J_URL=bolt://localhost:7687';
if (!url) console.log(`# knowledge-store database tests skipped: ${skip}`);

const page = (path: string, extra: Partial<PageInput> = {}): PageInput => ({ path, type: 'Note', title: `Title of ${path}`, body: `Body of ${path}`, ...extra });
const uid = (): string => `test-${randomUUID()}`;
const prefix = `tst-${randomUUID().slice(0, 8)}`;
const p = (name: string): string => `${prefix}/${name}`;

// ---------------------------------------------------------------- pure: validation and links

describe('page validation', () => {
  test('a valid page gets defaults', () => {
    const v = validatePage(page('preferences/food', { tags: ['food', 'likes'] }));
    assert.equal(v.status, 'stable');
    assert.deepEqual(v.tags, ['food', 'likes']);
  });

  test('invalid pages are rejected with a reason', () => {
    const bad: Array<[string, PageInput]> = [
      ['no title', { ...page('a'), title: '  ' }],
      ['no type', { ...page('a'), type: '' }],
      ['dot dot', page('a/../b')],
      ['uppercase', page('Notes/Todo')],
      ['md suffix', page('notes/todo.md')],
      ['leading slash', page('/notes/todo')],
      ['empty segment', page('notes//todo')],
      ['oversized body', { ...page('a'), body: 'x'.repeat(64 * 1024 + 1) }],
      ['bad status', { ...page('a'), status: 'archived' as never }],
      ['numeric tag', page('a', { tags: ['2024'] })],
      ['tag with space', page('a', { tags: ['two words'] })],
      ['bad stale_after', page('a', { stale_after: 'soon' })],
      ['source without id', page('a', { sources: [{ id: '' }] })],
    ];
    for (const [name, input] of bad) {
      assert.throws(() => validatePage(input), (e) => e instanceof StoreError && e.code === 'invalid', name);
    }
  });

  test('the body limit is 64 KB in bytes, not characters', () => {
    assert.doesNotThrow(() => validatePage({ ...page('a'), body: 'x'.repeat(64 * 1024) }));
    assert.throws(() => validatePage({ ...page('a'), body: 'é'.repeat(33 * 1024) }), StoreError);
  });
});

describe('link extraction', () => {
  test('absolute and relative links to pages', () => {
    const body = 'See [Anna](/people/anna.md) and [sibling](./b.md) and [up](../top.md) and [again](/people/anna.md#x).';
    assert.deepEqual(extractLinks(body, 'projects/a').sort(), ['people/anna', 'projects/b', 'top']);
  });

  test('ignores external, image, anchor, non-page links, code and itself', () => {
    const body = [
      '[web](https://example.com/x.md) [mail](mailto:a@b.c) ![img](/pics/a.md) [anchor](#top) [txt](/notes/a.txt)',
      '`[inline](/code/inline.md)`',
      '```\n[fenced](/code/fenced.md)\n```',
      '[self](/projects/a.md) [out of bounds](../../../etc/passwd.md)',
    ].join('\n');
    assert.deepEqual(extractLinks(body, 'projects/a'), []);
  });
});

describe('search text', () => {
  test('query syntax is searched as plain terms', () => {
    assert.equal(lucenePlain('foo AND (bar* OR "baz")'), 'foo bar baz');
    assert.equal(lucenePlain('  +-!:/ '), '');
  });
});

describe('structure', () => {
  test('Cypher is built only in the store and schema modules', () => {
    const dir = join(import.meta.dirname, '..', 'services', 'knowledge', 'src');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'store.ts' && f !== 'schema.ts')) {
      const text = readFileSync(join(dir, file), 'utf8');
      assert.doesNotMatch(text, /\.run\(|executeRead|executeWrite|\bMATCH\b|\bMERGE\b/, `${file} must not build queries`);
    }
  });
});

describe('a missing caller is refused before any data is touched', () => {
  const store = new PageStore({} as Driver);
  const refused = (e: unknown): boolean => e instanceof StoreError && e.code === 'caller';
  test('every operation', async () => {
    for (const caller of [undefined, { userId: '' }, { userId: '  ' }] as never[]) {
      await assert.rejects(store.write(caller, page('a')), refused);
      await assert.rejects(store.read(caller, 'a'), refused);
      await assert.rejects(store.list(caller), refused);
      await assert.rejects(store.search(caller, 'a'), refused);
      await assert.rejects(store.links(caller, 'a'), refused);
      await assert.rejects(store.deprecate(caller, 'a'), refused);
      await assert.rejects(store.delete(caller, 'a'), refused);
    }
  });
});

// ---------------------------------------------------------------- database

describe('knowledge store (Neo4j)', { skip }, () => {
  let driver: Driver;
  let clock = Date.parse('2026-01-01T00:00:00Z');
  const tick = (ms = 60_000): void => { clock += ms; };
  let store: PageStore;
  let admin: ProductAdmin;

  before(async () => {
    driver = createDriver({ url: url as string, ...(process.env['NEO4J_USER'] ? { user: process.env['NEO4J_USER'] } : {}), ...(process.env['NEO4J_PASSWORD'] ? { password: process.env['NEO4J_PASSWORD'] } : {}) });
    await ensureSchema(driver);
    store = new PageStore(driver, { now: () => new Date(clock) });
    admin = new ProductAdmin(driver, { now: () => new Date(clock) });
  });

  after(async () => {
    const s = driver.session();
    await s.run(`MATCH (p:Page) WHERE p.userId STARTS WITH 'test-' OR p.path STARTS WITH 'tst-' DETACH DELETE p`);
    await s.close();
    await driver.close();
  });

  test('schema setup is repeatable', async () => {
    await ensureSchema(driver);
  });

  test('create a page and read it back with its fields', async () => {
    const u = { userId: uid() };
    const written = await store.write(u, page(p('food'), {
      description: 'What I eat', tags: ['food'], generated: { by: 'human:paul' }, verified: { by: 'human:paul', at: '2026-01-01T00:00:00Z' },
      stale_after: '2027-01-01T00:00:00Z', sources: [{ id: 'chat', title: 'Chat' }],
    }));
    const read = await store.read(u, p('food'));
    assert.deepEqual(read, written);
    assert.equal(read?.scope, 'user');
    assert.equal(read?.status, 'stable');
    assert.deepEqual(read?.generated, { by: 'human:paul', at: '2026-01-01T00:00:00.000Z' });
    assert.deepEqual(read?.verified, { by: 'human:paul', at: '2026-01-01T00:00:00Z' });
    assert.equal(read?.stale_after, '2027-01-01T00:00:00Z');
    assert.deepEqual(read?.sources, [{ id: 'chat', title: 'Chat' }]);
    assert.equal(await store.read(u, p('missing')), null);
  });

  test('an invalid write stores nothing', async () => {
    const u = { userId: uid() };
    await assert.rejects(store.write(u, { ...page(p('bad')), title: '' }), StoreError);
    assert.equal(await store.read(u, p('bad')), null);
    assert.deepEqual(await store.list(u, { prefix: p('') }), []);
  });

  test('writing again replaces the page, refreshes generated.at and recomputes links', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('t')));
    await store.write(u, page(p('a'), { body: `[t](/${p('t')}.md)` }));
    const first = await store.read(u, p('a'));
    tick();
    await store.write(u, page(p('a'), { body: 'no links now', title: 'New title' }));
    const second = await store.read(u, p('a'));
    assert.equal(second?.title, 'New title');
    assert.equal(second?.body, 'no links now');
    assert.notEqual(second?.generated.at, first?.generated.at);
    assert.equal((await store.list(u, { prefix: p('a') })).length, 1);
    assert.deepEqual((await store.links(u, p('a')))?.outgoing, []);
    assert.deepEqual((await store.links(u, p('t')))?.backlinks, []);
  });

  test('links are readable in both directions', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('b')));
    await store.write(u, page(p('a'), { body: `See [B](/${p('b')}.md) and [rel](./b.md).` }));
    const a = await store.links(u, p('a'));
    assert.deepEqual(a?.outgoing.map((l) => [l.path, l.resolved]), [[p('b'), true]]);
    const b = await store.links(u, p('b'));
    assert.deepEqual(b?.backlinks.map((l) => l.path), [p('a')]);
    assert.equal(await store.links(u, p('nope')), null);
  });

  test('a link to a page created later resolves without rewriting the linking page', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('a'), { body: `[later](/${p('later')}.md)` }));
    assert.deepEqual((await store.links(u, p('a')))?.outgoing, [{ path: p('later'), resolved: false }]);
    const before = await store.read(u, p('a'));
    await store.write(u, page(p('later')));
    const out = (await store.links(u, p('a')))?.outgoing;
    assert.deepEqual(out?.map((l) => [l.path, l.resolved]), [[p('later'), true]]);
    assert.deepEqual(await store.read(u, p('a')), before);
    assert.deepEqual((await store.links(u, p('later')))?.backlinks.map((l) => l.path), [p('a')]);
  });

  test('search finds a page by body text and shows a snippet', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('note'), { body: 'My favourite fruit is the persimmon, always has been.' }));
    await store.write(u, page(p('other'), { body: 'Nothing relevant here' }));
    const hits = await store.search(u, 'persimmon');
    assert.deepEqual(hits.map((h) => h.path), [p('note')]);
    assert.match(hits[0]?.snippet ?? '', /persimmon/);
    assert.equal(hits[0]?.scope, 'user');
  });

  test('search covers title, description and tags, ignores query syntax, and respects the limit', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('x1'), { title: 'Quokka facts' }));
    await store.write(u, page(p('x2'), { description: 'about the quokka', body: 'b' }));
    await store.write(u, page(p('x3'), { tags: ['quokka'], body: 'b' }));
    assert.equal((await store.search(u, 'quokka')).length, 3);
    assert.equal((await store.search(u, 'quokka', { limit: 2 })).length, 2);
    assert.equal((await store.search(u, 'quokka AND (broken* OR "x')).length, 3);
    assert.deepEqual(await store.search(u, '   '), []);
  });

  test('deprecated pages are hidden from search unless asked for, and flagged', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('old'), { body: 'zebrafish colony' }));
    await store.deprecate(u, p('old'));
    assert.deepEqual(await store.search(u, 'zebrafish'), []);
    const hits = await store.search(u, 'zebrafish', { includeDeprecated: true });
    assert.equal(hits[0]?.status, 'deprecated');
  });

  test('list by prefix and by tag, ordered by path', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('projects/b'), { tags: ['work'] }));
    await store.write(u, page(p('projects/a'), { tags: ['work', 'x'] }));
    await store.write(u, page(p('notes/c'), { tags: ['x'] }));
    assert.deepEqual((await store.list(u, { prefix: p('projects/') })).map((s) => s.path), [p('projects/a'), p('projects/b')]);
    assert.deepEqual((await store.list(u, { prefix: p(''), tag: 'x' })).map((s) => s.path), [p('notes/c'), p('projects/a')]);
    assert.equal((await store.list(u, { prefix: p(''), limit: 1 })).length, 1);
    const s = (await store.list(u, { prefix: p('notes/') }))[0];
    assert.equal(s?.scope, 'user');
    assert.ok(s?.generated_at);
  });

  test('deprecate keeps content and links, and writing again reverses it', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('t')));
    await store.write(u, page(p('a'), { body: `[t](/${p('t')}.md)` }));
    const dep = await store.deprecate(u, p('a'));
    assert.equal(dep?.status, 'deprecated');
    assert.equal((await store.read(u, p('a')))?.body, `[t](/${p('t')}.md)`);
    assert.deepEqual((await store.links(u, p('a')))?.outgoing.map((l) => l.resolved), [true]);
    await store.write(u, page(p('a'), { body: `[t](/${p('t')}.md)` }));
    assert.equal((await store.read(u, p('a')))?.status, 'stable');
    assert.equal(await store.deprecate(u, p('missing')), null);
  });

  test('delete removes the page; links to it become unresolved and the linking page remains', async () => {
    const u = { userId: uid() };
    await store.write(u, page(p('t')));
    await store.write(u, page(p('a'), { body: `[t](/${p('t')}.md)` }));
    assert.equal(await store.delete(u, p('t')), true);
    assert.equal(await store.read(u, p('t')), null);
    assert.deepEqual((await store.links(u, p('a')))?.outgoing, [{ path: p('t'), resolved: false }]);
    assert.equal(await store.delete(u, p('t')), false);
  });

  describe('isolation between users', () => {
    test('the same path for two users holds two pages', async () => {
      const [a, b] = [{ userId: uid() }, { userId: uid() }];
      await store.write(a, page(p('todo'), { body: 'A secret mangosteen plan' }));
      await store.write(b, page(p('todo'), { body: 'B plan' }));
      assert.equal((await store.read(a, p('todo')))?.body, 'A secret mangosteen plan');
      assert.equal((await store.read(b, p('todo')))?.body, 'B plan');
    });

    test('another user cannot read, list, search, link, deprecate or delete a page', async () => {
      const [a, b] = [{ userId: uid() }, { userId: uid() }];
      await store.write(a, page(p('only-a'), { body: 'rambutan rambutan', tags: ['fruit'] }));
      await store.write(a, page(p('a2'), { body: `[x](/${p('only-a')}.md)` }));
      assert.equal(await store.read(b, p('only-a')), null);
      assert.deepEqual(await store.list(b, { prefix: p('') }), []);
      assert.deepEqual(await store.list(b, { tag: 'fruit', prefix: p('') }), []);
      assert.deepEqual(await store.search(b, 'rambutan'), []);
      assert.equal(await store.links(b, p('only-a')), null);
      assert.equal(await store.deprecate(b, p('only-a')), null);
      assert.equal(await store.delete(b, p('only-a')), false);
      assert.equal((await store.read(a, p('only-a')))?.status, 'stable');
    });

    test('a user\'s links never reach another user\'s page of the same path', async () => {
      const [a, b] = [{ userId: uid() }, { userId: uid() }];
      await store.write(b, page(p('shared-name')));
      await store.write(a, page(p('a'), { body: `[x](/${p('shared-name')}.md)` }));
      assert.deepEqual((await store.links(a, p('a')))?.outgoing, [{ path: p('shared-name'), resolved: false }]);
      assert.deepEqual((await store.links(b, p('shared-name')))?.backlinks, []);
    });
  });

  describe('product pages', () => {
    test('everyone sees them in read, list and search, marked as product', async () => {
      const [a, b] = [{ userId: uid() }, { userId: uid() }];
      await admin.write(page(p('about'), { body: 'The kumquat feature explained' }));
      for (const u of [a, b]) {
        assert.equal((await store.read(u, p('about')))?.scope, 'product');
        assert.deepEqual((await store.list(u, { prefix: p('about') })).map((s) => s.scope), ['product']);
        assert.deepEqual((await store.search(u, 'kumquat')).map((h) => h.scope), ['product']);
      }
    });

    test('the tools cannot change product pages', async () => {
      const u = { userId: uid() };
      await admin.write(page(p('fixed'), { body: 'original' }));
      const forbidden = (e: unknown): boolean => e instanceof StoreError && e.code === 'forbidden';
      await assert.rejects(store.write(u, page(p('fixed')), { scope: 'product' }), forbidden);
      await assert.rejects(store.deprecate(u, p('fixed'), { scope: 'product' }), forbidden);
      await assert.rejects(store.delete(u, p('fixed'), { scope: 'product' }), forbidden);
      assert.equal(await store.delete(u, p('fixed')), false);
      assert.equal(await store.deprecate(u, p('fixed')), null);
      assert.equal((await store.read(u, p('fixed')))?.body, 'original');
    });

    test('a user page at a product path shadows it for that user only', async () => {
      const [a, b] = [{ userId: uid() }, { userId: uid() }];
      await admin.write(page(p('faq'), { body: 'product answer' }));
      await store.write(a, page(p('faq'), { body: 'my own answer' }));
      assert.equal((await store.read(a, p('faq')))?.body, 'my own answer');
      assert.equal((await store.read(b, p('faq')))?.body, 'product answer');
      assert.equal((await admin.write(page(p('faq'), { body: 'product answer v2' }))).scope, 'product');
      assert.equal((await store.read(a, p('faq')))?.body, 'my own answer');
    });

    test('a user page can link to a product page, and shadowing and deleting re-point the link', async () => {
      const a = { userId: uid() };
      await admin.write(page(p('guide')));
      await store.write(a, page(p('mine'), { body: `[g](/${p('guide')}.md)` }));
      assert.equal((await store.links(a, p('mine')))?.outgoing[0]?.scope, 'product');
      await store.write(a, page(p('guide'), { title: 'My guide' }));
      assert.deepEqual((await store.links(a, p('mine')))?.outgoing.map((l) => [l.scope, l.title]), [['user', 'My guide']]);
      await store.delete(a, p('guide'));
      assert.equal((await store.links(a, p('mine')))?.outgoing[0]?.scope, 'product');
    });

    test('pages that link to a product page created later get the link', async () => {
      const a = { userId: uid() };
      await store.write(a, page(p('mine'), { body: `[g](/${p('later-guide')}.md)` }));
      assert.equal((await store.links(a, p('mine')))?.outgoing[0]?.resolved, false);
      await admin.write(page(p('later-guide')));
      assert.equal((await store.links(a, p('mine')))?.outgoing[0]?.resolved, true);
      assert.equal(await admin.delete(p('later-guide')), true);
      assert.equal((await store.links(a, p('mine')))?.outgoing[0]?.resolved, false);
    });
  });
});
