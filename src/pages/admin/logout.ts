import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { SESSION_COOKIE, revokeSession } from '../../lib/auth';

export const POST: APIRoute = async ({ cookies, redirect }) => {
  await revokeSession(env, env.DB, cookies.get(SESSION_COOKIE)?.value);
  cookies.delete(SESSION_COOKIE, { path: '/' });
  return redirect('/admin/login', 303);
};
