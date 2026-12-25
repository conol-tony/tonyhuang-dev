import { env } from 'cloudflare:workers';
import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, isSignedIn } from './lib/auth';

// Astro inlines its island loader, so scripts and styles need 'unsafe-inline'; everything else stays on this origin.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const onRequest = defineMiddleware(async (context, next) => {
  // Route on the path Astro matched, so encoded variants cannot sidestep the check.
  const path = context.url.pathname;
  const pattern = context.routePattern;
  const under = (prefix: string) =>
    [path, pattern].some((value) => value === prefix || value.startsWith(`${prefix}/`));
  const isApi = under('/api/admin');
  const isAdmin = isApi || under('/admin');
  const { method } = context.request;

  const respond = async () => {
    if (!isAdmin) return next();
    if (method !== 'GET' && method !== 'HEAD' && context.request.headers.get('origin') !== context.url.origin) {
      return new Response('Cross-origin request refused', { status: 403 });
    }
    if (pattern === '/admin/login') return next();
    if (await isSignedIn(env, env.DB, context.cookies.get(SESSION_COOKIE)?.value)) return next();
    if (isApi) return Response.json({ error: 'Your session has ended. Sign in again.', code: 'signed_out' }, { status: 401 });
    return context.redirect(`/admin/login?next=${encodeURIComponent(path + context.url.search)}`);
  };

  let response = await respond();
  // One address per page: /blog/ and /blog serve the same thing, so the slash goes.
  if (!isAdmin && (method === 'GET' || method === 'HEAD') && path.length > 1 && path.endsWith('/') && response.status === 200) {
    response = new Response(null, {
      status: 301,
      headers: { location: path.replace(/\/+$/, '') + context.url.search },
    });
  }
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  if (!response.headers.has('Content-Security-Policy')) response.headers.set('Content-Security-Policy', CSP);
  if (isAdmin) {
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex');
  } else if (!response.headers.has('Cache-Control')) {
    // Pages change when a post is saved or its scheduled time arrives, so browsers check every time.
    response.headers.set('Cache-Control', response.ok ? 'public, max-age=0, must-revalidate' : 'no-store');
  }
  return response;
});
