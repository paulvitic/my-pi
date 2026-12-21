/**
 * Entry point of the Knowledge MCP service.
 *
 *   node src/main.ts          (or: pnpm start:knowledge)
 *
 * Environment:
 *   KNOWLEDGE_TOKEN_SECRET  required; at least 32 bytes; the same value the agent session service signs with
 *   KNOWLEDGE_PORT          listen port (default 8790)
 *   KNOWLEDGE_HOST          listen address (default 127.0.0.1: only this machine can connect)
 *   NEO4J_URL               default bolt://127.0.0.1:7687
 *   NEO4J_USER, NEO4J_PASSWORD   Neo4j credentials (development defaults apply when unset)
 */
import { ConfigError, loadKnowledgeConfig } from './config.ts';
import { createDriver } from './connection.ts';
import { ensureSchema } from './schema.ts';
import { startKnowledgeServer } from './server.ts';
import { PageStore } from './store.ts';

const log = (message: string): void => console.log(`[knowledge] ${message}`);

let config;
try {
  config = loadKnowledgeConfig(process.env);
} catch (err) {
  console.error(err instanceof ConfigError ? `Configuration error: ${err.message}` : err);
  process.exit(1);
}

const driver = createDriver(config.neo4j);
try {
  await ensureSchema(driver);
} catch (err) {
  console.error(`Cannot use Neo4j at ${config.neo4j.url}: ${err instanceof Error ? err.message : String(err)}`);
  await driver.close();
  process.exit(1);
}

const server = await startKnowledgeServer({ store: new PageStore(driver), secret: config.tokenSecret, host: config.host, port: config.port, log });
log(`listening at ${server.url}${config.host === '127.0.0.1' ? '' : ' (not loopback only: make sure only the agent session service can reach it)'}`);

const shutdown = async (): Promise<void> => {
  await server.close();
  await driver.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
