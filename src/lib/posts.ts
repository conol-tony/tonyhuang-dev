import { HttpError, checkBase, conflict, nextStamp } from './errors';
import * as input from './input';
import { documentImageSizes } from './media';
import { renderDocument } from './render';
import { resolveSlug } from './slugs';
import { effectiveStatus, type PostStatus } from './status';

export { effectiveStatus, type PostStatus };
export type RevisionLabel = 'save' | 'publish' | 'restore' | 'autosave';
export type PostAction = 'save' | 'autosave' | 'publish' | 'schedule' | 'unpublish';

const ACTIONS: PostAction[] = ['save', 'autosave', 'publish', 'schedule', 'unpublish'];

/** Consecutive autosaves within this long of each other update one revision instead of adding more. */
export const AUTOSAVE_MERGE_MS = 10 * 60 * 1000;
export const REVISIONS_PER_PAGE = 50;

interface PostRow {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  cover_url: string | null;
  /** null: not written yet; '': decorative. */
  cover_alt: string | null;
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
  /** Set when later autosaves were merged into this one. */
  updated_at: string | null;
}

type State = Pick<Post, 'status' | 'scheduled_for' | 'published_at'>;

const SUMMARY_COLUMNS =
  'id, slug, title, excerpt, cover_url, cover_alt, tags, status, scheduled_for, published_at, word_count, created_at, updated_at';

/** The one rule for what the public may see. Binds a single parameter: the current time. */
const VISIBLE = `(status = 'published' OR (status = 'scheduled' AND scheduled_for <= ?))`;
const LIVE_DATE = 'COALESCE(published_at, scheduled_for)';

export const nowIso = () => new Date().toISOString();

const parse = <T extends { tags: string }>(row: T) => ({ ...row, tags: JSON.parse(row.tags) as string[] });

/** The date readers see: a due post the cron has not reached yet counts from its schedule. */
export const liveDate = (post: Pick<Post, 'published_at' | 'scheduled_for' | 'updated_at'>) =>
  post.published_at ?? post.scheduled_for ?? post.updated_at;

/** The post as the cron will leave it, so the admin never calls a live post "scheduled". */
export function settle<T extends State>(post: T, now = nowIso()): T {
  if (effectiveStatus(post, now) === post.status) return post;
  return { ...post, status: 'published', published_at: post.scheduled_for, scheduled_for: null };
}

export const displayTitle = (post: { title: string }) => post.title || 'Untitled';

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

/** Where an old slug of a visible post lives now, if anywhere. */
export async function findRedirect(db: D1Database, slug: string, now = nowIso()): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT posts.slug FROM post_slug_redirects JOIN posts ON posts.id = post_slug_redirects.post_id
       WHERE post_slug_redirects.slug = ? AND ${VISIBLE}`,
    )
    .bind(slug, now)
    .first<{ slug: string }>();
  return row?.slug ?? null;
}

// ---- Admin reads ----

/** Lists posts by the status readers see, so a due scheduled post is listed as published. */
export async function listPosts(db: D1Database, status?: PostStatus, now = nowIso()): Promise<PostSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS} FROM posts
       WHERE ?1 IS NULL OR (CASE WHEN status = 'scheduled' AND scheduled_for <= ?2 THEN 'published' ELSE status END) = ?1
       ORDER BY updated_at DESC`,
    )
    .bind(status ?? null, now)
    .all<Omit<PostRow, 'content_json' | 'html'>>();
  return results.map((row) => settle(parse(row), now));
}

/** A post with its status as readers see it now. */
export async function getPost(db: D1Database, id: string, now = nowIso()): Promise<Post | null> {
  const row = await db.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first<PostRow>();
  return row && settle(parse(row), now);
}

export type RevisionSummary = Omit<Revision, 'content_json' | 'html'>;

export async function listRevisions(
  db: D1Database,
  postId: string,
  { limit = REVISIONS_PER_PAGE, offset = 0 } = {},
): Promise<RevisionSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, post_id, title, label, word_count, created_at, updated_at FROM post_revisions
       WHERE post_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
    )
    .bind(postId, limit, offset)
    .all<RevisionSummary>();
  return results;
}

export async function countRevisions(db: D1Database, postId: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM post_revisions WHERE post_id = ?').bind(postId).first<{ count: number }>();
  return row?.count ?? 0;
}

export async function getRevision(db: D1Database, postId: string, id: string): Promise<Revision | null> {
  return db.prepare('SELECT * FROM post_revisions WHERE id = ? AND post_id = ?').bind(id, postId).first<Revision>();
}

// ---- Writes ----

const POST_COLUMNS = [
  'slug', 'title', 'excerpt', 'cover_url', 'cover_alt', 'tags', 'status', 'scheduled_for', 'published_at',
  'content_json', 'html', 'word_count', 'updated_at',
] as const;

const values = (post: Post) =>
  POST_COLUMNS.map((column) => (column === 'tags' ? JSON.stringify(post.tags) : post[column]));

function insertPost(db: D1Database, post: Post) {
  return db
    .prepare(
      `INSERT INTO posts (id, created_at, ${POST_COLUMNS.join(', ')})
       VALUES (?, ?, ${POST_COLUMNS.map(() => '?').join(', ')})`,
    )
    .bind(post.id, post.created_at, ...values(post));
}

/** Updates only if nobody else saved since `base`; the caller checks `meta.changes`. */
function updatePost(db: D1Database, post: Post, base: string) {
  return db
    .prepare(
      `UPDATE posts SET ${POST_COLUMNS.map((column) => `${column} = ?`).join(', ')}
       WHERE id = ? AND updated_at = ?`,
    )
    .bind(...values(post), post.id, base);
}

/** True in SQL only if `post` is what is stored, i.e. this write won. Guards the statements that follow it. */
const WON = 'EXISTS (SELECT 1 FROM posts WHERE id = ? AND updated_at = ? AND title = ? AND content_json = ?)';
const won = (post: Post) => [post.id, post.updated_at, post.title, post.content_json];

function insertRevision(db: D1Database, post: Post, label: RevisionLabel) {
  return db
    .prepare(
      `INSERT INTO post_revisions (id, post_id, title, content_json, html, label, word_count, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${WON}`,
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
      ...won(post),
    );
}

function mergeIntoRevision(db: D1Database, revisionId: string, post: Post) {
  return db
    .prepare(
      `UPDATE post_revisions SET title = ?, content_json = ?, html = ?, word_count = ?, updated_at = ?
       WHERE id = ? AND ${WON}`,
    )
    .bind(post.title, post.content_json, post.html, post.word_count, post.updated_at, revisionId, ...won(post));
}

/** Keeps an old public URL pointing at the post, and frees `slug` from any redirect it was. */
function redirectStatements(db: D1Database, post: Post, oldSlug: string | null) {
  return [
    db.prepare(`DELETE FROM post_slug_redirects WHERE slug = ? AND ${WON}`).bind(post.slug, ...won(post)),
    ...(oldSlug
      ? [
          db
            .prepare(
              `INSERT INTO post_slug_redirects (slug, post_id) SELECT ?, ? WHERE ${WON}
               ON CONFLICT (slug) DO UPDATE SET post_id = excluded.post_id`,
            )
            .bind(oldSlug, post.id, ...won(post)),
        ]
      : []),
  ];
}

/** Applies an action to the publishing state. `current` must already be settled. */
export function nextState(action: PostAction, current: State, scheduledFor: unknown, now: string): State {
  switch (action) {
    case 'publish':
      return { status: 'published', scheduled_for: null, published_at: current.published_at ?? now };
    case 'schedule':
      if (current.status === 'published') {
        throw new HttpError(409, 'This post is already live. Unpublish it first if you want to schedule it again.', {
          code: 'live',
        });
      }
      return { status: 'scheduled', scheduled_for: input.futureDate(scheduledFor, now), published_at: null };
    case 'unpublish':
      return { status: 'draft', scheduled_for: null, published_at: current.published_at };
    default: {
      // Saving a scheduled post with a new time moves the schedule; the editor sends the time it shows.
      const moved = scheduledFor !== undefined && scheduledFor !== null && scheduledFor !== '';
      if (current.status === 'scheduled' && moved) {
        const next = input.futureDate(scheduledFor, now);
        return { ...current, scheduled_for: next };
      }
      return { ...current };
    }
  }
}

/** Publication rules that hold for every write, whichever way the state was reached. */
function validate(post: Post) {
  if (post.status !== 'draft' && !post.title) {
    throw new HttpError(400, `A ${post.status} post needs a title`, { field: 'title' });
  }
}

/** Runs the write, turning a lost race into a 409 that carries the winner. */
async function commit(db: D1Database, post: Post, existing: Post | null, statements: D1PreparedStatement[]) {
  const write = existing ? updatePost(db, post, existing.updated_at) : insertPost(db, post);
  const [result] = await db.batch([write, ...statements]).catch((error: Error) => {
    if (/UNIQUE constraint failed: posts\.slug/.test(error.message)) {
      throw new HttpError(409, `The slug “${post.slug}” is already in use`, { field: 'slug' });
    }
    throw error;
  });
  if (existing && result.meta.changes === 0) {
    const current = await getPost(db, post.id);
    if (!current) throw new HttpError(404, 'This post no longer exists');
    throw conflict(current);
  }
}

/** Creates (`id` null) or updates a post, recording a revision when its content changed. */
export async function savePost(db: D1Database, id: string | null, body: input.Body, now = nowIso()): Promise<Post> {
  const action = (body.action ?? 'save') as PostAction;
  if (!ACTIONS.includes(action)) throw new HttpError(400, 'Unknown action');

  const existing = id === null ? null : await getPost(db, id, now);
  if (id !== null && !existing) throw new HttpError(404, 'This post no longer exists');
  if (existing) checkBase(body, existing);
  if (action === 'autosave' && existing && existing.status !== 'draft') {
    throw new HttpError(409, 'Only drafts are saved automatically');
  }

  const title = input.text(body, 'title', 300);
  if (!title && (action === 'publish' || action === 'schedule')) {
    throw new HttpError(400, 'Add a title before publishing', { field: 'title' });
  }
  const current: State = existing
    ? { status: existing.status, scheduled_for: existing.scheduled_for, published_at: existing.published_at }
    : { status: 'draft', scheduled_for: null, published_at: null };
  const state = nextState(action, current, body.scheduled_for, now);
  const postId = existing?.id ?? crypto.randomUUID();
  const requestedSlug = input.text(body, 'slug', 200);
  if (!requestedSlug && existing && existing.status !== 'draft') {
    throw new HttpError(400, `A ${existing.status} post needs a slug: its address would change`, { field: 'slug' });
  }
  const { blocks, json } = input.document(body);
  const { html, wordCount } = await renderDocument(blocks, await documentImageSizes(db, blocks), existing?.html);

  const post: Post = {
    id: postId,
    slug: await resolveSlug(db, 'posts', requestedSlug, title, postId),
    title,
    excerpt: input.text(body, 'excerpt', 600),
    cover_url: input.url(body, 'cover_url', 'The cover image URL'),
    cover_alt: input.alt(body, 'cover_alt'),
    tags: input.tags(body),
    ...state,
    content_json: json,
    html,
    word_count: wordCount,
    created_at: existing?.created_at ?? now,
    updated_at: nextStamp(now, existing?.updated_at),
  };
  validate(post);

  const contentChanged = !existing || existing.title !== post.title || existing.content_json !== post.content_json;
  const goesLive = post.status === 'published' && existing?.status !== 'published';
  const statements: D1PreparedStatement[] = [];
  if (contentChanged || goesLive) {
    const latest = action === 'autosave' && existing ? await latestRevision(db, existing.id) : null;
    const mergeable =
      latest?.label === 'autosave' && Date.parse(now) - Date.parse(latest.created_at) < AUTOSAVE_MERGE_MS;
    const label: RevisionLabel = goesLive ? 'publish' : action === 'autosave' ? 'autosave' : 'save';
    statements.push(mergeable && latest ? mergeIntoRevision(db, latest.id, post) : insertRevision(db, post, label));
  }
  // Only a URL readers may have seen is worth keeping.
  const wasPublic = existing?.status === 'published';
  if (existing && existing.slug !== post.slug) statements.push(...redirectStatements(db, post, wasPublic ? existing.slug : null));

  await commit(db, post, existing, statements);
  return post;
}

async function latestRevision(db: D1Database, postId: string) {
  return db
    .prepare('SELECT id, label, created_at FROM post_revisions WHERE post_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    .bind(postId)
    .first<Pick<Revision, 'id' | 'label' | 'created_at'>>();
}

export interface RestoreOptions {
  /** The author agreed to change a live post. Checked against the status at the moment of restoring. */
  confirmLive?: boolean;
  /** The `updated_at` the history page showed; restoring over newer edits needs a fresh look. */
  base?: string;
}

/** Puts an old version's title and content back, as a new revision. Publishing state stays as it is. */
export async function restoreRevision(
  db: D1Database,
  postId: string,
  revisionId: string,
  { confirmLive = false, base }: RestoreOptions = {},
  now = nowIso(),
): Promise<Post> {
  const [existing, revision] = await Promise.all([getPost(db, postId, now), getRevision(db, postId, revisionId)]);
  if (!existing || !revision) throw new HttpError(404, 'That version no longer exists');
  if (base !== undefined && base !== existing.updated_at) throw conflict(existing);
  if (existing.status === 'published' && !confirmLive) {
    throw new HttpError(409, 'This post is live now. Restoring this version changes what readers see.', {
      code: 'confirm_live',
    });
  }
  // Rendered again so that old versions pick up renderer fixes.
  const blocks = JSON.parse(revision.content_json);
  const { html, wordCount } = await renderDocument(blocks, await documentImageSizes(db, blocks), existing.html);
  const post: Post = {
    ...existing,
    // Older versions stored "Untitled" for a post without a title; it is not a title readers should see.
    title: revision.title === 'Untitled' ? '' : revision.title,
    content_json: revision.content_json,
    html,
    word_count: wordCount,
    updated_at: nextStamp(now, existing.updated_at),
  };
  validate(post);
  await commit(db, post, existing, [insertRevision(db, post, 'restore')]);
  return post;
}

export async function deletePost(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM post_revisions WHERE post_id = ?').bind(id),
    db.prepare('DELETE FROM post_slug_redirects WHERE post_id = ?').bind(id),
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
