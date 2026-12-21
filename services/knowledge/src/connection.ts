/** Connecting to Neo4j. Settings come from the environment (see docs: NEO4J_URL, NEO4J_USER, NEO4J_PASSWORD). */
import neo4j, { type Driver } from 'neo4j-driver';

export interface Neo4jSettings {
  readonly url: string;
  readonly user?: string;
  readonly password?: string;
}

export function createDriver(settings: Neo4jSettings): Driver {
  return neo4j.driver(settings.url, neo4j.auth.basic(settings.user ?? 'neo4j', settings.password ?? 'dev_only_not_secret'));
}
