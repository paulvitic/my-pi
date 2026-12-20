/**
 * The local model serves one run at a time (design D6): the inference server cannot run sessions
 * in parallel. The gate admits one holder, first come first served. A second user is refused, not
 * queued; the refusal says who holds it. Paid-provider users will bypass it once a provider setting
 * exists (ADR 007).
 */

export interface GateHolder {
  /** Stable key of the user (their user id, or the implicit local user). */
  readonly key: string;
  readonly displayName: string;
}

export interface GateLease {
  readonly ok: true;
  /** Idempotent. */
  release(): void;
}

export interface GateRefusal {
  readonly ok: false;
  readonly holder: GateHolder;
}

export class InferenceGate {
  #holder: GateHolder | undefined;
  #token = 0;

  /** Takes the model for one run, or says who has it. */
  tryAcquire(holder: GateHolder): GateLease | GateRefusal {
    if (this.#holder) return { ok: false, holder: this.#holder };
    this.#holder = holder;
    const token = ++this.#token;
    return {
      ok: true,
      release: () => {
        if (this.#token === token) this.#holder = undefined;
      },
    };
  }

  /** Who holds the model right now, if anyone. */
  current(): GateHolder | undefined {
    return this.#holder;
  }
}
