/** Why a store operation was refused. `invalid`: bad input; `forbidden`: wrong scope; `caller`: no user; `not_found`. */
export type StoreErrorCode = 'invalid' | 'forbidden' | 'caller' | 'not_found';

export class StoreError extends Error {
  readonly code: StoreErrorCode;
  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}
