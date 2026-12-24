import { env } from 'cloudflare:workers';
import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, verifySession } from './lib/auth';

export const onRequest = defineMiddleware(async (context, next) => {
  // Route on the path Astro matched, so encoded variants cannot sidestep the check.
  const path = context.url.pathname;
  const pattern = context.routePattern;
  const under = (prefix: string) =>
    [path, pattern].some((value) => value === prefix || value.startsWith(`${prefix}/`));
  const isApi = under('/api/admin');
  const isAdmin = isApi || under('/admin');

  const respond = async () => {
    if (!isAdmin) return next();
    const { method } = context.request;
    if (method !== 'GET' && method !== 'HEAD' && context.request.headers.get('origin') !== context.url.origin) {
      return new Response('Cross-origin request refused', { status: 403 });
    }
    if (pattern === '/admin/login') return next();
    if (await verifySession(env, context.cookies.get(SESSION_COOKIE)?.value)) return next();
    if (isApi) return Response.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
    return context.redirect(`/admin/login?next=${encodeURIComponent(path + context.url.search)}`);
  };

  const response = await respond();
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  if (isAdmin) {
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex');
  }
  return response;
});
