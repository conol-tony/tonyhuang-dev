import { HttpError, checkBase, conflict, nextStamp } from './errors';
import * as input from './input';
import { nowIso } from './posts';
import { documentImageSizes } from './media';
import { renderDocument } from './render';
import { resolveSlug } from './slugs';

export type ProjectStatus = 'draft' | 'published';

interface ProjectRow {
  id: string;
  slug: string;
  title: string;
  summary: string;
  content_json: string;
  html: string;
  url: string | null;
  repo_url: string | null;
  image_url: string | null;
  /** null: not written yet; '': decorative. */
  image_alt: string | null;
  tags: string;
  status: ProjectStatus;
  sort_order: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export type Project = Omit<ProjectRow, 'tags'> & { tags: string[] };

const parse = (row: ProjectRow): Project => ({ ...row, tags: JSON.parse(row.tags) });

/**
 * A project with something written about it has its own page. One without links straight to its site;
 * its /projects/<slug> address redirects there, and is left out of the sitemap.
 */
export const hasPage = (project: Pick<Project, 'html'>) => project.html.trim() !== '';
export const externalUrl = (project: Pick<Project, 'url' | 'repo_url'>) => project.url ?? project.repo_url;
export const projectHref = (project: Project) =>
  hasPage(project) ? `/projects/${project.slug}` : (externalUrl(project) ?? `/projects/${project.slug}`);

export async function listPublishedProjects(db: D1Database, limit = 1000): Promise<Project[]> {
  const { results } = await db
    .prepare(`SELECT * FROM projects WHERE status = 'published' ORDER BY sort_order, created_at LIMIT ?`)
    .bind(limit)
    .all<ProjectRow>();
  return results.map(parse);
}

export async function getPublishedProject(db: D1Database, slug: string): Promise<Project | null> {
  const row = await db
    .prepare(`SELECT * FROM projects WHERE slug = ? AND status = 'published'`)
    .bind(slug)
    .first<ProjectRow>();
  return row && parse(row);
}

export async function listProjects(db: D1Database): Promise<Project[]> {
  const { results } = await db.prepare('SELECT * FROM projects ORDER BY sort_order, created_at').all<ProjectRow>();
  return results.map(parse);
}

export async function getProject(db: D1Database, id: string): Promise<Project | null> {
  const row = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<ProjectRow>();
  return row && parse(row);
}

export async function saveProject(
  db: D1Database,
  id: string | null,
  body: input.Body,
  now = nowIso(),
): Promise<Project> {
  const existing = id === null ? null : await getProject(db, id);
  if (id !== null && !existing) throw new HttpError(404, 'This project no longer exists');
  if (existing) checkBase(body, existing);

  const title = input.text(body, 'title', 300);
  if (!title) throw new HttpError(400, 'Add a title', { field: 'title' });
  if (body.status !== 'draft' && body.status !== 'published') throw new HttpError(400, 'Unknown status');
  const sortOrder = Number(body.sort_order ?? 0);
  if (!Number.isSafeInteger(sortOrder)) throw new HttpError(400, 'Order must be a whole number');

  const projectId = existing?.id ?? crypto.randomUUID();
  const { blocks, json } = input.document(body);
  const project: Project = {
    id: projectId,
    slug: await resolveSlug(db, 'projects', input.text(body, 'slug', 200), title, projectId),
    title,
    summary: input.text(body, 'summary', 600),
    content_json: json,
    html: (await renderDocument(blocks, await documentImageSizes(db, blocks), existing?.html)).html,
    url: input.url(body, 'url', 'Website'),
    repo_url: input.url(body, 'repo_url', 'Source code'),
    image_url: input.url(body, 'image_url', 'The image URL'),
    image_alt: input.alt(body, 'image_alt'),
    tags: input.tags(body),
    status: body.status,
    sort_order: sortOrder,
    published_at: existing?.published_at ?? (body.status === 'published' ? now : null),
    created_at: existing?.created_at ?? now,
    updated_at: nextStamp(now, existing?.updated_at),
  };
  const columns = [
    'slug', 'title', 'summary', 'content_json', 'html', 'url', 'repo_url', 'image_url', 'image_alt', 'tags',
    'status', 'sort_order', 'published_at', 'updated_at',
  ] as const;
  const values = columns.map((column) => (column === 'tags' ? JSON.stringify(project.tags) : project[column]));
  const statement = existing
    ? db
        .prepare(`UPDATE projects SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ? AND updated_at = ?`)
        .bind(...values, project.id, existing.updated_at)
    : db
        .prepare(`INSERT INTO projects (id, created_at, ${columns.join(', ')}) VALUES (?, ?, ${columns.map(() => '?').join(', ')})`)
        .bind(project.id, project.created_at, ...values);
  const { meta } = await statement.run().catch((error: Error) => {
    if (/UNIQUE constraint failed: projects\.slug/.test(error.message)) {
      throw new HttpError(409, `The slug “${project.slug}” is already in use`, { field: 'slug' });
    }
    throw error;
  });
  if (existing && meta.changes === 0) {
    const current = await getProject(db, project.id);
    if (!current) throw new HttpError(404, 'This project no longer exists');
    throw conflict(current);
  }
  return project;
}

export async function deleteProject(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
}
