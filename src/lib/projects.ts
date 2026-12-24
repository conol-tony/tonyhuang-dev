import { HttpError } from './errors';
import * as input from './input';
import { nowIso } from './posts';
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
  tags: string;
  status: ProjectStatus;
  sort_order: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export type Project = Omit<ProjectRow, 'tags'> & { tags: string[] };

const parse = (row: ProjectRow): Project => ({ ...row, tags: JSON.parse(row.tags) });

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

  const title = input.text(body, 'title', 300);
  if (!title) throw new HttpError(400, 'Add a title');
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
    html: renderDocument(blocks).html,
    url: input.url(body, 'url'),
    repo_url: input.url(body, 'repo_url'),
    image_url: input.url(body, 'image_url'),
    tags: input.tags(body),
    status: body.status,
    sort_order: sortOrder,
    published_at: existing?.published_at ?? (body.status === 'published' ? now : null),
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  await db
    .prepare(
      `INSERT INTO projects (id, slug, title, summary, content_json, html, url, repo_url, image_url, tags,
                             status, sort_order, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         slug = excluded.slug, title = excluded.title, summary = excluded.summary,
         content_json = excluded.content_json, html = excluded.html, url = excluded.url,
         repo_url = excluded.repo_url, image_url = excluded.image_url, tags = excluded.tags,
         status = excluded.status, sort_order = excluded.sort_order,
         published_at = excluded.published_at, updated_at = excluded.updated_at`,
    )
    .bind(
      project.id,
      project.slug,
      project.title,
      project.summary,
      project.content_json,
      project.html,
      project.url,
      project.repo_url,
      project.image_url,
      JSON.stringify(project.tags),
      project.status,
      project.sort_order,
      project.published_at,
      project.created_at,
      project.updated_at,
    )
    .run();
  return project;
}

export async function deleteProject(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
}
