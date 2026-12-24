import { HttpError } from './errors';
import { MAX_SLUG, slugify } from './text';

/** `base-n`, shortened so the whole slug still fits and slugify leaves it as it is. */
const withSuffix = (base: string, n: number) => `${slugify(base, MAX_SLUG - String(n).length - 1)}-${n}`;

/**
 * Picks the slug to store. A slug the author typed must be free; one generated
 * from the title gets a numeric suffix until it is. Generated slugs also avoid the
 * old addresses of other posts, which still lead readers to those posts.
 */
export async function resolveSlug(
  db: D1Database,
  table: 'posts' | 'projects',
  requested: string,
  title: string,
  ownId: string,
): Promise<string> {
  const inUse = async (slug: string) =>
    (await db.prepare(`SELECT 1 FROM ${table} WHERE slug = ? AND id <> ?`).bind(slug, ownId).first()) !== null;
  const redirected = async (slug: string) =>
    table === 'posts' &&
    (await db.prepare('SELECT 1 FROM post_slug_redirects WHERE slug = ? AND post_id <> ?').bind(slug, ownId).first()) !== null;

  if (requested) {
    // The stored slug comes back unchanged, even one made under older rules.
    const own = await db.prepare(`SELECT slug FROM ${table} WHERE id = ?`).bind(ownId).first<{ slug: string }>();
    if (own && requested === own.slug) return own.slug;
    const slug = slugify(requested);
    if (!slug) throw new HttpError(400, 'The slug needs at least one letter or digit', { field: 'slug' });
    if (await inUse(slug)) throw new HttpError(409, `The slug “${slug}” is already in use`, { field: 'slug' });
    return slug;
  }
  const base = slugify(title) || 'untitled';
  let slug = base;
  for (let n = 2; (await inUse(slug)) || (await redirected(slug)); n++) slug = withSuffix(base, n);
  return slug;
}
