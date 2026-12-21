// errors.ts — every failure of a source reaches the app as one code (L7.1). An error a source throws with no
// code, or with a word that isn't one, is 'changed': the source needs a fix.
import { CODES, type Code } from './types.ts';

export class SourceError extends Error {
  readonly code: Code;
  /** For 'throttled': when the site may be asked again, in the clock's milliseconds. */
  readonly until?: number;
  /** The answer's status, where an answer was read. */
  readonly status?: number;
  /** For 'check': the site's page a person passes it on, where a sign names one. */
  readonly page?: string;
  constructor(code: Code, message: string = code, more: { until?: number; status?: number; page?: string } = {}) {
    super(message);
    this.name = 'SourceError';
    this.code = code;
    if (more.until !== undefined) this.until = more.until;
    if (more.status !== undefined) this.status = more.status;
    if (more.page !== undefined) this.page = more.page;
  }
}

export const isCode = (word: unknown): word is Code => (CODES as readonly unknown[]).includes(word);

/** Any thrown value as a SourceError: its own code where it carries one of the list, else 'changed'. */
export function asSourceError(thrown: unknown): SourceError {
  if (thrown instanceof SourceError) return thrown;
  const of = (thrown ?? {}) as { code?: unknown; message?: unknown; until?: unknown; status?: unknown; page?: unknown };
  const message = typeof of.message === 'string' ? of.message : String(thrown);
  return new SourceError(isCode(of.code) ? of.code : 'changed', message, {
    ...(typeof of.until === 'number' ? { until: of.until } : {}),
    ...(typeof of.status === 'number' ? { status: of.status } : {}),
    ...(typeof of.page === 'string' ? { page: of.page } : {}),
  });
}
