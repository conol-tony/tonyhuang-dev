import { env } from 'cloudflare:workers';
import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { SITE } from '../consts';
import { listVisiblePostsWithHtml, liveDate } from '../lib/posts';

export const GET: APIRoute = async () => {
  const posts = await listVisiblePostsWithHtml(env.DB, 30);
  const response = await rss({
    title: SITE.title,
    description: SITE.description,
    site: SITE.url,
    trailingSlash: false,
    items: posts.map((post) => ({
      title: post.title,
      link: `/blog/${post.slug}`,
      pubDate: new Date(liveDate(post)),
      description: post.excerpt,
      categories: post.tags,
      // Feed readers have no base URL, so site-relative links must be absolute.
      content: post.html.replace(/ (src|href)="\/(?!\/)/g, ` $1="${SITE.url}/`),
    })),
  });
  response.headers.set('cache-control', 'public, max-age=300');
  return response;
};
