import type { APIContext, APIRoute } from 'astro';
import { HttpError } from './errors';
import type { Body } from './input';

/** Runs an admin API handler, turning its result or HttpError into JSON. */
export function api(handler: (context: APIContext) => Promise<unknown>): APIRoute {
  return async (context) => {
    try {
      return Response.json((await handler(context)) ?? { ok: true });
    } catch (error) {
      if (error instanceof HttpError) {
        return Response.json({ ...error.details, error: error.message }, { status: error.status });
      }
      console.error(error);
      return Response.json({ error: 'Something went wrong on the server' }, { status: 500 });
    }
  };
}

export async function readJson(request: Request): Promise<Body> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected a JSON object');
  return body as Body;
}
