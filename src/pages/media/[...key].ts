import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { serveMedia } from '../../lib/media';

export const GET: APIRoute = async ({ params, request }) =>
  (await serveMedia(env.MEDIA, params.key ?? '', request)) ?? new Response(null, { status: 404 });
