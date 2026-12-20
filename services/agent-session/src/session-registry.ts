/**
 * One conversation per user (design D1). A host holds a user's conversation; creating one is cheap
 * (no session or helper process until the user's first message), so a host is made on first contact
 * and never reaches into another user's. The inference gate is shared by all hosts.
 */
import { InferenceGate } from './inference-gate.ts';
import { SessionHost, type HostOptions } from './session-host.ts';
import type { SessionFactory } from './types.ts';

/** The implicit user when identity is off. */
export const LOCAL_USER_KEY = 'local';

export interface RegistryOptions {
  readonly factory: SessionFactory;
  readonly gate?: InferenceGate;
  /** Options every host gets (the owner and display name are set per user). */
  readonly host?: Omit<HostOptions, 'owner' | 'ownerName' | 'gate'>;
}

export class SessionRegistry {
  readonly gate: InferenceGate;
  readonly #factory: SessionFactory;
  readonly #hostOptions: Omit<HostOptions, 'owner' | 'ownerName' | 'gate'>;
  readonly #hosts = new Map<string, SessionHost>();

  constructor(options: RegistryOptions) {
    this.#factory = options.factory;
    this.gate = options.gate ?? new InferenceGate();
    this.#hostOptions = options.host ?? {};
  }

  /** The user's host, made on first contact. `userId` is undefined when identity is off. */
  getOrCreate(userId: string | undefined, displayName?: string): SessionHost {
    const key = userId ?? LOCAL_USER_KEY;
    let host = this.#hosts.get(key);
    if (!host) {
      host = new SessionHost(this.#factory, {
        ...this.#hostOptions,
        ...(userId !== undefined ? { owner: userId } : {}),
        ...(displayName !== undefined ? { ownerName: displayName } : {}),
        gate: this.gate,
      });
      this.#hosts.set(key, host);
    }
    return host;
  }

  /** The user's host if they have one. */
  get(userId: string | undefined): SessionHost | undefined {
    return this.#hosts.get(userId ?? LOCAL_USER_KEY);
  }

  hosts(): SessionHost[] {
    return [...this.#hosts.values()];
  }

  /** Stops every run and releases every session (service shutdown). */
  async disposeAll(): Promise<void> {
    await Promise.all([...this.#hosts.values()].map((h) => h.dispose()));
    this.#hosts.clear();
  }
}
