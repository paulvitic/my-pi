import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { CREDENTIAL_TYPES, type ApprovalMetadata, type CredentialType, type ToolBackend, type ToolClassification, type ToolRegistration } from './types.ts';

/** Tools the gateway serves, by name. Populated from configuration (see loadRegistry). */
export type ToolRegistry = ReadonlyMap<string, ToolRegistration>;

export function emptyRegistry(): ToolRegistry {
  return new Map();
}

/** The configuration is wrong; the message says which tool and what to fix. */
export class RegistryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegistryConfigError';
  }
}

const NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const CLASSIFICATIONS: readonly ToolClassification[] = ['read-only', 'mutation-gated'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseBackend(label: string, raw: unknown, baseDir: string): ToolBackend {
  if (!isObj(raw)) throw new RegistryConfigError(`${label}: "backend" is required`);
  if (raw['type'] === 'in-process') {
    const handler = raw['handler'];
    if (typeof handler !== 'string' || !/^.+#[A-Za-z_$][\w$]*$/.test(handler)) {
      throw new RegistryConfigError(`${label}: in-process backend needs "handler" as "<file>#<export>"`);
    }
    const file = resolve(baseDir, handler.slice(0, handler.lastIndexOf('#')));
    if (!existsSync(file)) throw new RegistryConfigError(`${label}: handler file not found: ${file}`);
    return { type: 'in-process', handler };
  }
  if (raw['type'] === 'http-service') {
    const url = raw['url'];
    let parsed: URL | undefined;
    try {
      parsed = typeof url === 'string' ? new URL(url) : undefined;
    } catch {
      parsed = undefined;
    }
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      throw new RegistryConfigError(`${label}: http-service backend needs a valid http(s) "url" (got ${JSON.stringify(url)})`);
    }
    const timeoutMs = raw['timeoutMs'];
    if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !(timeoutMs > 0))) {
      throw new RegistryConfigError(`${label}: "timeoutMs" must be a positive number`);
    }
    return { type: 'http-service', url: parsed.toString(), ...(timeoutMs !== undefined ? { timeoutMs } : {}) };
  }
  throw new RegistryConfigError(`${label}: backend "type" must be "in-process" or "http-service"`);
}

function parseApproval(label: string, raw: unknown, classification: ToolClassification): ApprovalMetadata | undefined {
  if (raw === undefined) return undefined;
  if (classification !== 'mutation-gated') throw new RegistryConfigError(`${label}: "approval" only applies to mutation-gated tools`);
  if (!isObj(raw)) throw new RegistryConfigError(`${label}: "approval" must be a mapping`);
  const { description, hint, timeoutMs } = raw;
  if (description !== undefined && (typeof description !== 'string' || description.trim() === '')) throw new RegistryConfigError(`${label}: approval "description" must be a non-empty string`);
  if (hint !== undefined && typeof hint !== 'string') throw new RegistryConfigError(`${label}: approval "hint" must be a string`);
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !(timeoutMs > 0))) throw new RegistryConfigError(`${label}: approval "timeoutMs" must be a positive number`);
  return {
    ...(description !== undefined ? { description: description as string } : {}),
    ...(hint !== undefined ? { hint: hint as string } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs: timeoutMs as number } : {}),
  };
}

function parseTool(raw: unknown, index: number, baseDir: string): ToolRegistration {
  if (!isObj(raw)) throw new RegistryConfigError(`tools[${index}]: must be a mapping`);
  const name = raw['name'];
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    throw new RegistryConfigError(`tools[${index}]: "name" must be lower_snake_case (got ${JSON.stringify(name)})`);
  }
  const label = `tool "${name}"`;
  const description = raw['description'];
  if (typeof description !== 'string' || description.trim() === '') throw new RegistryConfigError(`${label}: "description" is required`);
  const inputSchema = raw['inputSchema'];
  if (!isObj(inputSchema) || inputSchema['type'] !== 'object') {
    throw new RegistryConfigError(`${label}: "inputSchema" must be a JSON Schema with type: object`);
  }
  const classification = raw['classification'];
  if (!CLASSIFICATIONS.includes(classification as ToolClassification)) {
    throw new RegistryConfigError(`${label}: "classification" must be read-only or mutation-gated`);
  }
  const credentialType = raw['credentialType'];
  if (credentialType !== undefined && !CREDENTIAL_TYPES.includes(credentialType as CredentialType)) {
    throw new RegistryConfigError(`${label}: "credentialType" must be one of ${CREDENTIAL_TYPES.join(', ')}`);
  }
  const approval = parseApproval(label, raw['approval'], classification as ToolClassification);
  return {
    name,
    description,
    inputSchema: inputSchema as ToolRegistration['inputSchema'],
    classification: classification as ToolClassification,
    backend: parseBackend(label, raw['backend'], baseDir),
    ...(credentialType !== undefined ? { credentialType: credentialType as CredentialType } : {}),
    ...(approval !== undefined ? { approval } : {}),
  };
}

/** Validates parsed YAML and returns the typed registry. `baseDir` resolves handler paths. */
export function buildRegistry(doc: unknown, baseDir: string): ToolRegistry {
  if (!isObj(doc) || !Array.isArray(doc['tools'])) throw new RegistryConfigError('config must contain a "tools" list');
  const registry = new Map<string, ToolRegistration>();
  doc['tools'].forEach((raw, i) => {
    const tool = parseTool(raw, i, baseDir);
    if (registry.has(tool.name)) throw new RegistryConfigError(`tool "${tool.name}" is registered twice`);
    registry.set(tool.name, tool);
  });
  return registry;
}

/** Reads and validates a config file. Throws RegistryConfigError on any problem. */
export function loadRegistry(configPath: string): ToolRegistry {
  let text: string;
  try {
    text = readFileSync(configPath, 'utf8');
  } catch (err) {
    throw new RegistryConfigError(`cannot read gateway config ${configPath}: ${(err as Error).message}`);
  }
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (err) {
    throw new RegistryConfigError(`gateway config ${configPath} is not valid YAML: ${(err as Error).message}`);
  }
  return buildRegistry(doc, dirname(resolve(configPath)));
}

/**
 * Startup diagnostic: which http-service tools cannot be reached right now. A backend that is
 * down does not stop the gateway (calls to it return a structured error); this only informs.
 */
export async function findUnreachableServices(
  registry: ToolRegistry,
  probe: (url: string) => Promise<boolean>,
): Promise<string[]> {
  const down: string[] = [];
  for (const tool of registry.values()) {
    if (tool.backend.type === 'http-service' && !(await probe(tool.backend.url))) down.push(tool.name);
  }
  return down;
}

/** Default probe: any HTTP response (even an error status) means something is listening. */
export async function httpProbe(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    await fetch(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
    return true;
  } catch {
    return false;
  }
}
