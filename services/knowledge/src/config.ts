/** Service settings from the environment, checked before anything is started. */
import type { Neo4jSettings } from './connection.ts';
import { MIN_SECRET_BYTES } from '@my-pi/service-token';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export const DEFAULT_PORT = 8790;
export const DEFAULT_HOST = '127.0.0.1';

export interface KnowledgeConfig {
  readonly port: number;
  readonly host: string;
  readonly tokenSecret: string;
  readonly neo4j: Neo4jSettings;
}

/** The token secret must be at least 32 bytes. */
export function requireTokenSecret(secret: string | undefined): string {
  if (secret === undefined || secret === '') throw new ConfigError('KNOWLEDGE_TOKEN_SECRET is required (a secret of at least 32 bytes shared with the agent session service).');
  if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) throw new ConfigError(`KNOWLEDGE_TOKEN_SECRET is too short: it must be at least ${MIN_SECRET_BYTES} bytes.`);
  return secret;
}

export function loadKnowledgeConfig(env: Readonly<Record<string, string | undefined>>): KnowledgeConfig {
  const tokenSecret = requireTokenSecret(env['KNOWLEDGE_TOKEN_SECRET']);
  const rawPort = env['KNOWLEDGE_PORT'];
  let port = DEFAULT_PORT;
  if (rawPort !== undefined && rawPort !== '') {
    port = Number(rawPort);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError(`KNOWLEDGE_PORT must be a port number (got "${rawPort}").`);
  }
  return {
    port,
    host: env['KNOWLEDGE_HOST'] || DEFAULT_HOST,
    tokenSecret,
    neo4j: {
      url: env['NEO4J_URL'] || 'bolt://127.0.0.1:7687',
      ...(env['NEO4J_USER'] ? { user: env['NEO4J_USER'] } : {}),
      ...(env['NEO4J_PASSWORD'] ? { password: env['NEO4J_PASSWORD'] } : {}),
    },
  };
}
