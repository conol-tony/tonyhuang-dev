import { HttpError } from './errors';
import * as input from './input';
import { renderDocument } from './render';
import { resolveSlug } from './slugs';

export type PostStatus = 'draft' | 'scheduled' | 'published';
export type RevisionLabel = 'save' | 'publish' | 'restore' | 'autosave';
export type PostAction = 'save' | 'autosave' | 'publish' | 'schedule' | 'unpublish';

const ACTIONS: PostAction[] = ['save', 'autosave', 'publish', 'schedule', 'unpublish'];

interface PostRow {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  cover_url: string | null;
  tags: string;
  status: PostStatus;
  scheduled_for: string | null;
  published_at: string | null;
  content_json: string;
  html: string;
  word_count: number;
  created_at: string;
  updated_at: string;
}

export type Post = Omit<PostRow, 'tags'> & { tags: string[] };
/** A post without its body, for lists. */
export type PostSummary = Omit<Post, 'content_json' | 'html'>;

export interface Revision {
  id: string;
  post_id: string;
  title: string;
  content_json: string;
  html: string;
  label: RevisionLabel;
  word_count: number;
  created_at: string;
}

const SUMMARY_COLUMNS =
  'id, slug, title, excerpt, cover_url, tags, status, scheduled_for, published_at, word_count, created_at, updated_at';

/** The one rule for what the public may see. Binds a single parameter: the current time. */
const VISIBLE = `(status = 'published' OR (status = 'scheduled' AND scheduled_for <= ?))`;
const LIVE_DATE = 'COALESCE(published_at, scheduled_for)';

export const nowIso = () => new Date().toISOString();

const parse = <T extends { tags: string }>(row: T) => ({ ...row, tags: JSON.parse(row.tags) as string[] });

/** The date readers see: a due post the cron has not reached yet counts from its schedule. */
export const liveDate = (post: Pick<Post, 'published_at' | 'scheduled_for' | 'updated_at'>) =>
  post.published_at ?? post.scheduled_for ?? post.updated_at;

// ---- Public reads ----

export async function listVisiblePosts(db: D1Database, limit = 1000, now = nowIso()): Promise<PostSummary[]> {
  const { results } = await db
    .prepare(`SELECT ${SUMMARY_COLUMNS} FROM posts WHERE ${VISIBLE} ORDER BY ${LIVE_DATE} DESC LIMIT ?`)
    .bind(now, limit)
    .all<Omit<PostRow, 'content_json' | 'html'>>();
  return results.map(parse);
}

export async function listVisiblePostsWithHtml(db: D1Database, limit: number, now = nowIso()): Promise<Post[]> {
  const { results } = await db
    .prepare(`SELECT * FROM posts WHERE ${VISIBLE} ORDER BY ${LIVE_DATE} DESC LIMIT ?`)
    .bind(now, limit)
    .all<PostRow>();
  return results.map(parse);
}

export async function getVisiblePost(db: D1Database, slug: string, now = nowIso()): Promise<Post | null> {
  const row = await db.prepare(`SELECT * FROM posts WHERE slug = ? AND ${VISIBLE}`).bind(slug, now).first<PostRow>();
  return row && parse(row);
}

// ---- Admin reads ----

export async function listPosts(db: D1Database, status?: PostStatus): Promise<PostSummary[]> {
  const { results } = await db
    .prepare(`SELECT ${SUMMARY_COLUMNS} FROM posts WHERE ?1 IS NULL OR status = ?1 ORDER BY updated_at DESC`)
    .bind(status ?? null)
    .all<Omit<PostRow, 'content_json' | 'html'>>();
  return results.map(parse);
}

export async function getPost(db: D1Database, id: string): Promise<Post | null> {
  const row = await db.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first<PostRow>();
  return row && parse(row);
}

export async function listRevisions(
  db: D1Database,
  postId: string,
): Promise<Omit<Revision, 'content_json' | 'html'>[]> {
  const { results } = await db
    .prepare(
      `SELECT id, post_id, title, label, word_count, created_at FROM post_revisions
       WHERE post_id = ? ORDER BY created_at DESC, rowid DESC`,
    )
    .bind(postId)
    .all<Omit<Revision, 'content_json' | 'html'>>();
  return results;
}

export async function getRevision(db: D1Database, postId: string, id: string): Promise<Revision | null> {
  return db.prepare('SELECT * FROM post_revisions WHERE id = ? AND post_id = ?').bind(id, postId).first<Revision>();
}

// ---- Writes ----

function insertRevision(db: D1Database, post: Post, label: RevisionLabel) {
  return db
    .prepare(
      `INSERT INTO post_revisions (id, post_id, title, content_json, html, label, word_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      post.id,
      post.title,
      post.content_json,
      post.html,
      label,
      post.word_count,
      post.updated_at,
    );
}

function writePost(db: D1Database, post: Post) {
  return db
    .prepare(
      `INSERT INTO posts (id, slug, title, excerpt, cover_url, tags, status, scheduled_for, published_at,
                          content_json, html, word_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         slug = excluded.slug, title = excluded.title, excerpt = excluded.excerpt,
         cover_url = excluded.cover_url, tags = excluded.tags, status = excluded.status,
         scheduled_for = excluded.scheduled_for, published_at = excluded.published_at,
         content_json = excluded.content_json, html = excluded.html,
         word_count = excluded.word_count, updated_at = excluded.updated_at`,
    )
    .bind(
      post.id,
      post.slug,
      post.title,
      post.excerpt,
      post.cover_url,
      JSON.stringify(post.tags),
      post.status,
      post.scheduled_for,
      post.published_at,
      post.content_json,
      post.html,
      post.word_count,
      post.created_at,
      post.updated_at,
    );
}

/** Applies an action to the publishing state. A plain save never changes it. */
export function nextState(
  action: PostAction,
  current: Pick<Post, 'status' | 'scheduled_for' | 'published_at'>,
  scheduledFor: unknown,
  now: string,
): Pick<Post, 'status' | 'scheduled_for' | 'published_at'> {
  switch (action) {
    case 'publish': {
      // A scheduled post whose time has passed is already live; keep that date.
      const wentLive =
        current.status === 'scheduled' && current.scheduled_for && current.scheduled_for <= now
          ? current.scheduled_for
          : null;
      return { status: 'published', scheduled_for: null, published_at: current.published_at ?? wentLive ?? now };
    }
    case 'schedule':
      return { status: 'scheduled', scheduled_for: input.futureDate(scheduledFor, now), published_at: null };
    case 'unpublish':
      return { status: 'draft', scheduled_for: null, published_at: current.published_at };
    default:
      return { status: current.status, scheduled_for: current.scheduled_for, published_at: current.published_at };
  }
}

/** Creates (`id` null) or updates a post, recording a revision when its content changed. */
export async function savePost(db: D1Database, id: string | null, body: input.Body, now = nowIso()): Promise<Post> {
  const action = (body.action ?? 'save') as PostAction;
  if (!ACTIONS.includes(action)) throw new HttpError(400, 'Unknown action');

  const existing = id === null ? null : await getPost(db, id);
  if (id !== null && !existing) throw new HttpError(404, 'This post no longer exists');
  if (existing && body.base_updated_at && body.base_updated_at !== existing.updated_at) {
    throw new HttpError(409, 'This post was changed somewhere else. Reload to get the latest version.');
  }
  if (action === 'autosave' && existing && existing.status !== 'draft') {
    throw new HttpError(409, 'Only drafts are saved automatically');
  }

  const title = input.text(body, 'title', 300);
  if (!title && (action === 'publish' || action === 'schedule')) {
    throw new HttpError(400, 'Add a title before publishing');
  }
  const postId = existing?.id ?? crypto.randomUUID();
  const { blocks, json } = input.document(body);
  const { html, wordCount } = renderDocument(blocks);
  const current = existing ?? { status: 'draft' as const, scheduled_for: null, published_at: null };

  const post: Post = {
    id: postId,
    slug: await resolveSlug(db, 'posts', input.text(body, 'slug', 200), title, postId),
    title: title || 'Untitled',
    excerpt: input.text(body, 'excerpt', 600),
    cover_url: input.url(body, 'cover_url'),
    tags: input.tags(body),
    ...nextState(action, current, body.scheduled_for, now),
    content_json: json,
    html,
    word_count: wordCount,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };

  const contentChanged = !existing || existing.title !== post.title || existing.content_json !== post.content_json;
  const goesLive = action === 'publish' && existing?.status !== 'published';
  const label: RevisionLabel = action === 'publish' || action === 'autosave' ? action : 'save';
  await db.batch([
    writePost(db, post),
    ...(contentChanged || goesLive ? [insertRevision(db, post, label)] : []),
  ]);
  return post;
}

/** Puts an old version's title and content back, as a new revision. Publishing state stays as it is. */
export async function restoreRevision(
  db: D1Database,
  postId: string,
  revisionId: string,
  now = nowIso(),
): Promise<Post> {
  const [existing, revision] = await Promise.all([getPost(db, postId), getRevision(db, postId, revisionId)]);
  if (!existing || !revision) throw new HttpError(404, 'That version no longer exists');
  // Rendered again so that old versions pick up renderer fixes.
  const { html, wordCount } = renderDocument(JSON.parse(revision.content_json));
  const post: Post = {
    ...existing,
    title: revision.title,
    content_json: revision.content_json,
    html,
    word_count: wordCount,
    updated_at: now,
  };
  await db.batch([writePost(db, post), insertRevision(db, post, 'restore')]);
  return post;
}

export async function deletePost(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM post_revisions WHERE post_id = ?').bind(id),
    db.prepare('DELETE FROM posts WHERE id = ?').bind(id),
  ]);
}

/** Cron job: turns due scheduled posts into published ones. Returns how many changed. */
export async function publishDuePosts(db: D1Database, now = nowIso()): Promise<number> {
  const { meta } = await db
    .prepare(
      `UPDATE posts SET status = 'published', published_at = scheduled_for, scheduled_for = NULL
       WHERE status = 'scheduled' AND scheduled_for <= ?`,
    )
    .bind(now)
    .run();
  return meta.changes;
}
