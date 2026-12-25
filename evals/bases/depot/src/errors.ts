export type ErrorCode = 'invalid' | 'not_found' | 'conflict' | 'forbidden';

/** An error that the caller can do something about. The API turns the code into an HTTP status. */
export class DepotError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'DepotError';
    this.code = code;
  }
}

export const invalid = (message: string) => new DepotError('invalid', message);
export const notFound = (what: string, id: string) => new DepotError('not_found', `There is no ${what} ${id}`);
export const conflict = (message: string) => new DepotError('conflict', message);
export const forbidden = (message: string) => new DepotError('forbidden', message);

export const HTTP_STATUS: Record<ErrorCode, number> = {
  invalid: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
};
