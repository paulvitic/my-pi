/** Database schema for the page store. Idempotent; safe to run on every start. */
import type { Driver } from 'neo4j-driver';

export const FULLTEXT_INDEX = 'page_text';

export async function ensureSchema(driver: Driver): Promise<void> {
  const session = driver.session();
  try {
    await session.run('CREATE CONSTRAINT page_key IF NOT EXISTS FOR (p:Page) REQUIRE p.key IS UNIQUE');
    await session.run('CREATE INDEX page_path IF NOT EXISTS FOR (p:Page) ON (p.path)');
    await session.run('CREATE INDEX page_user IF NOT EXISTS FOR (p:Page) ON (p.userId)');
    await session.run(`CREATE FULLTEXT INDEX ${FULLTEXT_INDEX} IF NOT EXISTS FOR (p:Page) ON EACH [p.title, p.description, p.body, p.tags]`);
    await session.run('CALL db.awaitIndexes(60)');
  } finally {
    await session.close();
  }
}
