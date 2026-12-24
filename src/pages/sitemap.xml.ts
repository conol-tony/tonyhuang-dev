import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { SITE } from '../consts';
import { listVisiblePosts } from '../lib/posts';
import { hasPage, listPublishedProjects } from '../lib/projects';
import { escapeHtml } from '../lib/render';

export const GET: APIRoute = async () => {
  const [posts, projects] = await Promise.all([listVisiblePosts(env.DB), listPublishedProjects(env.DB)]);
  const entries: [path: string, lastmod?: string][] = [
    ['/'],
    ['/blog'],
    ['/projects'],
    ...posts.map((post): [string, string] => [`/blog/${post.slug}`, post.updated_at]),
    ...projects
      .filter(hasPage)
      .map((project): [string, string] => [`/projects/${project.slug}`, project.updated_at]),
  ];
  const urls = entries.map(
    ([path, lastmod]) =>
      `<url><loc>${escapeHtml(new URL(path, SITE.url).href)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`,
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>\n`,
    { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' } },
  );
};
