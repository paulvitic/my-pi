import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import {
  CREDENTIAL_TYPES, type ApprovalMetadata, type CredentialType, type IdentityTokenSettings, type ServiceRegistration, type ToolClassification, type ToolRegistration,
} from './types.ts';

/** In-process tools, by name. */
export type ToolRegistry = ReadonlyMap<string, ToolRegistration>;

export interface SessionExtrasConfig {
  readonly tools: ToolRegistry;
  readonly services: readonly ServiceRegistration[];
  /** Services whose `urlEnv` setting is not set: not configured here, so left out without a warning. */
  readonly notConfigured: readonly string[];
}

/** The configuration is wrong; the message says which tool or service and what to fix. */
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

function parseApprovalObject(label: string, raw: unknown): ApprovalMetadata {
  if (!isObj(raw)) throw new RegistryConfigError(`${label}: "approval" must be a mapping`);
  const { description, hint, details, timeoutMs } = raw;
  if (description !== undefined && (typeof description !== 'string' || description.trim() === '')) throw new RegistryConfigError(`${label}: approval "description" must be a non-empty string`);
  if (hint !== undefined && typeof hint !== 'string') throw new RegistryConfigError(`${label}: approval "hint" must be a string`);
  if (details !== undefined && (typeof details !== 'string' || details.trim() === '')) throw new RegistryConfigError(`${label}: approval "details" must be a non-empty string`);
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !(timeoutMs > 0))) throw new RegistryConfigError(`${label}: approval "timeoutMs" must be a positive number`);
  return {
    ...(description !== undefined ? { description: description as string } : {}),
    ...(hint !== undefined ? { hint: hint as string } : {}),
    ...(details !== undefined ? { details: details as string } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs: timeoutMs as number } : {}),
  };
}

function parseCredentialType(label: string, raw: unknown): CredentialType | undefined {
  if (raw === undefined) return undefined;
  if (!CREDENTIAL_TYPES.includes(raw as CredentialType)) throw new RegistryConfigError(`${label}: "credentialType" must be one of ${CREDENTIAL_TYPES.join(', ')}`);
  return raw as CredentialType;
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
  const handler = raw['handler'];
  if (typeof handler !== 'string' || !/^.+#[A-Za-z_$][\w$]*$/.test(handler)) {
    throw new RegistryConfigError(`${label}: "handler" must be "<file>#<export>" (remote services go under "services:")`);
  }
  const file = resolve(baseDir, handler.slice(0, handler.lastIndexOf('#')));
  if (!existsSync(file)) throw new RegistryConfigError(`${label}: handler file not found: ${file}`);
  const approvalRaw = raw['approval'];
  if (approvalRaw !== undefined && classification !== 'mutation-gated') throw new RegistryConfigError(`${label}: "approval" only applies to mutation-gated tools`);
  const credentialType = parseCredentialType(label, raw['credentialType']);
  return {
    name,
    description,
    inputSchema: inputSchema as ToolRegistration['inputSchema'],
    classification: classification as ToolClassification,
    handler,
    ...(credentialType !== undefined ? { credentialType } : {}),
    ...(approvalRaw !== undefined ? { approval: parseApprovalObject(label, approvalRaw) } : {}),
  };
}

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

function parseIdentityToken(label: string, raw: unknown): IdentityTokenSettings | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) throw new RegistryConfigError(`${label}: "identityToken" must be a mapping with "audience" and "secretEnv"`);
  const { audience, secretEnv, ttlMs } = raw;
  if (typeof audience !== 'string' || audience.trim() === '') throw new RegistryConfigError(`${label}: identityToken "audience" is required`);
  if (typeof secretEnv !== 'string' || !ENV_NAME.test(secretEnv)) throw new RegistryConfigError(`${label}: identityToken "secretEnv" must be the NAME of an environment variable (the secret itself never goes in this file)`);
  if (ttlMs !== undefined && (typeof ttlMs !== 'number' || !(ttlMs > 0))) throw new RegistryConfigError(`${label}: identityToken "ttlMs" must be a positive number`);
  return { audience, secretEnv, ...(ttlMs !== undefined ? { ttlMs } : {}) };
}

/** `undefined`: the service names an environment variable for its URL and that variable is not set. */
function parseService(raw: unknown, index: number, env: Readonly<Record<string, string | undefined>>): ServiceRegistration | { notConfigured: string } {
  if (!isObj(raw)) throw new RegistryConfigError(`services[${index}]: must be a mapping`);
  const name = raw['name'];
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    throw new RegistryConfigError(`services[${index}]: "name" must be lower_snake_case (got ${JSON.stringify(name)})`);
  }
  const label = `service "${name}"`;
  const urlEnv = raw['urlEnv'];
  if (urlEnv !== undefined && raw['url'] !== undefined) throw new RegistryConfigError(`${label}: give either "url" or "urlEnv", not both`);
  if (urlEnv !== undefined && (typeof urlEnv !== 'string' || !ENV_NAME.test(urlEnv))) throw new RegistryConfigError(`${label}: "urlEnv" must be the NAME of an environment variable`);
  if (typeof urlEnv === 'string' && (env[urlEnv] === undefined || env[urlEnv] === '')) return { notConfigured: name };
  const url = typeof urlEnv === 'string' ? env[urlEnv] : raw['url'];
  let parsed: URL | undefined;
  try {
    parsed = typeof url === 'string' ? new URL(url) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    throw new RegistryConfigError(`${label}: needs a valid http(s) "url" (got ${JSON.stringify(url)})`);
  }
  const timeoutMs = raw['timeoutMs'];
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !(timeoutMs > 0))) throw new RegistryConfigError(`${label}: "timeoutMs" must be a positive number`);
  const readOnly = raw['readOnlyTools'] ?? [];
  if (!Array.isArray(readOnly) || !readOnly.every((t) => typeof t === 'string')) throw new RegistryConfigError(`${label}: "readOnlyTools" must be a list of tool names`);
  const approvalsRaw = raw['approvals'] ?? {};
  if (!isObj(approvalsRaw)) throw new RegistryConfigError(`${label}: "approvals" must map tool names to approval settings`);
  const approvals: Record<string, ApprovalMetadata> = {};
  for (const [tool, value] of Object.entries(approvalsRaw)) {
    if ((readOnly as string[]).includes(tool)) throw new RegistryConfigError(`${label}: "${tool}" is read-only, so it cannot have approval settings`);
    approvals[tool] = parseApprovalObject(`${label} tool "${tool}"`, value);
  }
  const credentialType = parseCredentialType(label, raw['credentialType']);
  const identityToken = parseIdentityToken(label, raw['identityToken']);
  if (credentialType !== undefined && identityToken !== undefined) throw new RegistryConfigError(`${label}: use either "credentialType" or "identityToken", not both`);
  return {
    name,
    url: parsed.toString(),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(credentialType !== undefined ? { credentialType } : {}),
    ...(identityToken !== undefined ? { identityToken } : {}),
    readOnlyTools: readOnly as string[],
    approvals,
  };
}

/** Validates parsed YAML. `baseDir` resolves handler paths. Both lists are optional. */
export function buildSessionExtrasConfig(doc: unknown, baseDir: string, env: Readonly<Record<string, string | undefined>> = process.env): SessionExtrasConfig {
  if (!isObj(doc)) throw new RegistryConfigError('config must be a mapping with "tools" and/or "services" lists');
  const toolsRaw = doc['tools'] ?? [];
  const servicesRaw = doc['services'] ?? [];
  if (!Array.isArray(toolsRaw)) throw new RegistryConfigError('"tools" must be a list');
  if (!Array.isArray(servicesRaw)) throw new RegistryConfigError('"services" must be a list');
  const tools = new Map<string, ToolRegistration>();
  toolsRaw.forEach((raw, i) => {
    const tool = parseTool(raw, i, baseDir);
    if (tools.has(tool.name)) throw new RegistryConfigError(`tool "${tool.name}" is registered twice`);
    tools.set(tool.name, tool);
  });
  const services: ServiceRegistration[] = [];
  const notConfigured: string[] = [];
  servicesRaw.forEach((raw, i) => {
    const service = parseService(raw, i, env);
    if ('notConfigured' in service) {
      notConfigured.push(service.notConfigured);
      return;
    }
    if (services.some((s) => s.name === service.name)) throw new RegistryConfigError(`service "${service.name}" is registered twice`);
    services.push(service);
  });
  return { tools, services, notConfigured };
}

/** The in-process tools of a parsed config (convenience for tests and small callers). */
export function buildRegistry(doc: unknown, baseDir: string): ToolRegistry {
  return buildSessionExtrasConfig(doc, baseDir).tools;
}

/** Reads and validates a config file. Throws RegistryConfigError on any problem. */
export function loadSessionExtrasConfig(configPath: string, env: Readonly<Record<string, string | undefined>> = process.env): SessionExtrasConfig {
  let text: string;
  try {
    text = readFileSync(configPath, 'utf8');
  } catch (err) {
    throw new RegistryConfigError(`cannot read session-extras config ${configPath}: ${(err as Error).message}`);
  }
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (err) {
    throw new RegistryConfigError(`session-extras config ${configPath} is not valid YAML: ${(err as Error).message}`);
  }
  return buildSessionExtrasConfig(doc, dirname(resolve(configPath)), env);
}

/**
 * Startup diagnostic: which services cannot be reached right now. A service that is down does not
 * stop anything (calls to it return an error); this only informs.
 */
export async function findUnreachableServices(
  services: readonly ServiceRegistration[],
  probe: (url: string) => Promise<boolean>,
): Promise<string[]> {
  const down: string[] = [];
  for (const s of services) if (!(await probe(s.url))) down.push(s.name);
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
