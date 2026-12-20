import type { CredentialStore } from './credential-store.ts';
import type { ToolContext, ToolRegistration } from './types.ts';

/** The tool needs a credential the current user has not provided. Safe to show the agent and user. */
export class MissingCredentialError extends Error {
  readonly credentialType: string;
  constructor(credentialType: string, reason: 'no-user' | 'not-stored') {
    super(
      reason === 'no-user'
        ? `This tool needs your ${credentialType} account, but you are not signed in. Sign in, connect your account, then try again.`
        : `You have not connected your ${credentialType} account yet. Connect it (this is done outside the chat), then ask me again.`,
    );
    this.name = 'MissingCredentialError';
    this.credentialType = credentialType;
  }
}

export interface ContextOptions {
  /** The authenticated owner of the session, read at call time (design D1b); null when identity is off. */
  readonly getUserId: () => string | null;
  /** Without a store, tools that declare a credentialType fail with a missing-credential error. */
  readonly credentials?: CredentialStore;
}

/**
 * Builds the `contextFor` function of the router. The user comes from the session, never from the
 * agent's arguments; the credential is looked up for that user only, and only for the tool's own
 * `credentialType`.
 */
export function createContextFor(options: ContextOptions): (tool: ToolRegistration) => Promise<ToolContext> {
  return async (tool) => {
    const userId = options.getUserId();
    if (tool.credentialType === undefined) return { userId, credentials: {} };
    if (userId === null) throw new MissingCredentialError(tool.credentialType, 'no-user');
    const value = options.credentials ? await options.credentials.getCredential(userId, tool.credentialType) : null;
    if (value === null) throw new MissingCredentialError(tool.credentialType, 'not-stored');
    return { userId, credentials: { [tool.credentialType]: value } };
  };
}
