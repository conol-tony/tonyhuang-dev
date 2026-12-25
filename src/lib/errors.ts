/** An error whose message is safe to show to the author. `details` are sent along in the JSON body. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Someone saved since this editor loaded. `current` is what is stored now, for the editor to offer. */
export const conflict = (current: unknown, message = 'This was changed in another tab or window since you opened it.') =>
  new HttpError(409, message, { code: 'conflict', current });

/** The edit token every update must send: the `updated_at` the editor loaded. */
export function checkBase(body: Record<string, unknown>, current: { updated_at: string }) {
  const base = body.base_updated_at;
  if (typeof base !== 'string') throw new HttpError(400, 'base_updated_at is required when updating');
  if (base !== current.updated_at) throw conflict(current);
}

/** A timestamp for a write that is always later than the previous one, so it works as a version. */
export function nextStamp(now: string, previous: string | undefined): string {
  if (!previous || now > previous) return now;
  return new Date(Date.parse(previous) + 1).toISOString();
}
