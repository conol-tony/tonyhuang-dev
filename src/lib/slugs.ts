import { HttpError } from './errors';
import { slugify } from './text';

/**
 * Picks the slug to store. A slug the author typed must be free; one generated
 * from the title gets a numeric suffix until it is.
 */
export async function resolveSlug(
  db: D1Database,
  table: 'posts' | 'projects',
  requested: string,
  title: string,
  ownId: string,
): Promise<string> {
  const taken = async (slug: string) =>
    (await db.prepare(`SELECT 1 FROM ${table} WHERE slug = ? AND id <> ?`).bind(slug, ownId).first()) !== null;

  if (requested) {
    const slug = slugify(requested);
    if (!slug) throw new HttpError(400, 'The slug needs at least one letter or digit', { field: 'slug' });
    if (await taken(slug)) throw new HttpError(409, `The slug “${slug}” is already in use`, { field: 'slug' });
    return slug;
  }
  const base = slugify(title) || 'untitled';
  let slug = base;
  for (let n = 2; await taken(slug); n++) slug = `${base}-${n}`;
  return slug;
}
