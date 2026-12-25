import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { linkTarget } from '../src/lib/input';
import { uploadImage } from '../src/lib/media';
import {
  AUTOSAVE_MERGE_MS,
  deletePost,
  findRedirect,
  getPost,
  getVisiblePost,
  listPosts,
  listRevisions,
  listVisiblePosts,
  publishDuePosts,
  restoreRevision,
  savePost,
  type Post,
} from '../src/lib/posts';
import { getProfile, saveProfile } from '../src/lib/profile';
import { getProject, getPublishedProject, listPublishedProjects, saveProject, type Project } from '../src/lib/projects';
import { paragraph, startStorage } from './helpers';

let storage: Awaited<ReturnType<typeof startStorage>>;
let db: D1Database;
beforeAll(async () => {
  storage = await startStorage();
  db = storage.db;
});
afterAll(() => storage.stop());
beforeEach(async () => {
  await db.batch(
    ['post_slug_redirects', 'post_revisions', 'posts', 'projects', 'profile', 'media'].map((table) => db.prepare(`DELETE FROM ${table}`)),
  );
});

/** Noon on 1 January 2027, plus some minutes. */
const at = (minutes: number) => new Date(Date.UTC(2027, 0, 1, 12, minutes)).toISOString();
const draft = (title: string, body = 'Hello') => ({ title, content: [paragraph(body)] });
const labels = async (id: string) => (await listRevisions(db, id)).map((revision) => revision.label);
/** Saves over `post` as an editor that loaded it would. */
const update = (post: Post, body: Record<string, unknown>, now?: string) =>
  savePost(db, post.id, { slug: post.slug, ...body, base_updated_at: post.updated_at }, now);

describe('slugs', () => {
  it('numbers generated slugs, but refuses a typed one that is taken', async () => {
    expect((await savePost(db, null, draft('Same title'))).slug).toBe('same-title');
    expect((await savePost(db, null, draft('Same title'))).slug).toBe('same-title-2');
    await expect(savePost(db, null, { ...draft('Other'), slug: 'same-title' })).rejects.toMatchObject({ status: 409 });
  });

  it('lets a post keep its own slug', async () => {
    const post = await savePost(db, null, draft('Mine'));
    expect((await update(post, { ...draft('Mine, renamed'), slug: 'mine' })).slug).toBe('mine');
  });

  it('refuses to clear the slug of a live post, which would move it', async () => {
    const post = await savePost(db, null, { ...draft('Live'), action: 'publish' }, at(0));
    await expect(update(post, { ...draft('Live, renamed'), slug: '' }, at(1))).rejects.toMatchObject({ status: 400 });
    expect((await getPost(db, post.id, at(2)))!.slug).toBe('live');
  });

  it('redirects the old address of a live post after a rename', async () => {
    const post = await savePost(db, null, { ...draft('Old name'), action: 'publish' }, at(0));
    await update(post, { ...draft('Old name'), slug: 'new-name' }, at(1));
    expect(await findRedirect(db, 'old-name', at(2))).toBe('new-name');
    // A draft's slug was never public, so renaming it leaves no redirect.
    const hidden = await savePost(db, null, draft('Hidden'), at(0));
    await update(hidden, { ...draft('Hidden'), slug: 'elsewhere' }, at(1));
    expect(await findRedirect(db, 'hidden', at(2))).toBeNull();
  });

  it('does not hand the old address of a renamed post to a new one', async () => {
    const post = await savePost(db, null, { ...draft('Weekly notes'), action: 'publish' }, at(0));
    await update(post, { ...draft('Weekly notes'), slug: 'review-notes' }, at(1));
    const newcomer = await savePost(db, null, { ...draft('Weekly notes'), action: 'publish' }, at(2));
    expect(newcomer.slug).toBe('weekly-notes-2');
    expect(await findRedirect(db, 'weekly-notes', at(3))).toBe('review-notes');
  });

  it('leaves room for the number in long generated slugs, so they survive the next save', async () => {
    const title = 'x'.repeat(120);
    const first = await savePost(db, null, draft(title), at(0));
    const second = await savePost(db, null, draft(title), at(1));
    expect([first.slug.length, second.slug]).toEqual([80, `${'x'.repeat(78)}-2`]);
    const reopened = await getPost(db, second.id, at(2));
    expect((await update(reopened!, { ...draft(title), excerpt: 'Edited', slug: reopened!.slug }, at(3))).slug).toBe(second.slug);
  });

  it('accepts a stored slug as it is, even one made under older rules', async () => {
    const post = await savePost(db, null, draft('Old rules'), at(0));
    const legacy = `${'y'.repeat(80)}-2`;
    await db.prepare('UPDATE posts SET slug = ? WHERE id = ?').bind(legacy, post.id).run();
    const stored = (await getPost(db, post.id, at(1)))!;
    expect((await update(stored, { ...draft('Old rules'), slug: legacy }, at(2))).slug).toBe(legacy);
  });
});

describe('visibility', () => {
  it('hides drafts and shows published posts', async () => {
    const post = await savePost(db, null, draft('Post'), at(0));
    expect(await getVisiblePost(db, 'post', at(1))).toBeNull();
    const published = await update(post, { ...draft('Post'), action: 'publish' }, at(2));
    expect(await getVisiblePost(db, 'post', at(3))).toMatchObject({ status: 'published', published_at: at(2) });
    await update(published, { ...draft('Post'), action: 'unpublish' }, at(4));
    expect(await listVisiblePosts(db, 10, at(5))).toEqual([]);
  });

  it('shows a scheduled post from its time on, even before the cron runs', async () => {
    await savePost(db, null, { ...draft('Later'), action: 'schedule', scheduled_for: at(30) }, at(0));
    expect(await getVisiblePost(db, 'later', at(29))).toBeNull();
    expect(await getVisiblePost(db, 'later', at(30))).toMatchObject({ status: 'scheduled' });
    expect(await listVisiblePosts(db, 10, at(30))).toHaveLength(1);
  });

  it('calls a due scheduled post published in the admin too, before the cron runs', async () => {
    const post = await savePost(db, null, { ...draft('Due'), action: 'schedule', scheduled_for: at(10) }, at(0));
    expect(await getPost(db, post.id, at(9))).toMatchObject({ status: 'scheduled', scheduled_for: at(10) });
    expect(await getPost(db, post.id, at(10))).toMatchObject({ status: 'published', published_at: at(10), scheduled_for: null });
    expect((await listPosts(db, 'scheduled', at(11))).map((item) => item.title)).toEqual([]);
    expect((await listPosts(db, 'published', at(11))).map((item) => item.title)).toEqual(['Due']);
    expect((await listPosts(db, undefined, at(11)))[0].status).toBe('published');
  });

  it('publishes due posts from the cron, dated by their schedule', async () => {
    const due = await savePost(db, null, { ...draft('Due'), action: 'schedule', scheduled_for: at(10) }, at(0));
    await savePost(db, null, { ...draft('Not yet'), action: 'schedule', scheduled_for: at(20) }, at(0));
    expect(await publishDuePosts(db, at(14))).toBe(1);
    expect(await getPost(db, due.id, at(14))).toMatchObject({ status: 'published', published_at: at(10), scheduled_for: null });
    expect(await publishDuePosts(db, at(14))).toBe(0);
    expect(await listPosts(db, 'scheduled', at(14))).toHaveLength(1);
  });

  it('normalises the scheduled time to UTC and rejects the past', async () => {
    const post = await savePost(db, null, { ...draft('Zoned'), action: 'schedule', scheduled_for: '2027-01-01T21:00:00+08:00' }, at(0));
    expect(post.scheduled_for).toBe('2027-01-01T13:00:00.000Z');
    for (const scheduled_for of [at(-1), at(0), 'soon', null]) {
      await expect(savePost(db, null, { ...draft('x'), action: 'schedule', scheduled_for }, at(0))).rejects.toMatchObject({ status: 400 });
    }
  });

  it('keeps the first publication date through later edits, and sorts newest first', async () => {
    const old = await savePost(db, null, { ...draft('Old'), action: 'publish' }, at(0));
    await savePost(db, null, { ...draft('New'), action: 'publish' }, at(5));
    await update(old, draft('Old', 'edited'), at(9));
    expect((await listVisiblePosts(db, 10, at(10))).map((post) => post.title)).toEqual(['New', 'Old']);
    expect(await getPost(db, old.id, at(10))).toMatchObject({ status: 'published', published_at: at(0) });
  });
});

describe('rescheduling', () => {
  it('moves the schedule when a scheduled post is saved with a new time', async () => {
    const post = await savePost(db, null, { ...draft('Moved'), action: 'schedule', scheduled_for: at(30) }, at(0));
    const moved = await update(post, { ...draft('Moved'), scheduled_for: at(60) }, at(1));
    expect(moved).toMatchObject({ status: 'scheduled', scheduled_for: at(60) });
    expect(await getPost(db, post.id, at(2))).toMatchObject({ scheduled_for: at(60) });
    expect(await getVisiblePost(db, 'moved', at(30))).toBeNull();
    expect(await getVisiblePost(db, 'moved', at(60))).not.toBeNull();
  });

  it('rejects a new time in the past, and leaves the old one', async () => {
    const post = await savePost(db, null, { ...draft('Kept'), action: 'schedule', scheduled_for: at(30) }, at(0));
    await expect(update(post, { ...draft('Kept'), scheduled_for: at(-5) }, at(1))).rejects.toMatchObject({ status: 400 });
    expect(await getPost(db, post.id, at(2))).toMatchObject({ scheduled_for: at(30) });
  });

  it('will not schedule a post that has gone live in the meantime', async () => {
    const post = await savePost(db, null, { ...draft('Gone'), action: 'schedule', scheduled_for: at(10) }, at(0));
    await expect(update(post, { ...draft('Gone'), action: 'schedule', scheduled_for: at(60) }, at(11))).rejects.toMatchObject({
      status: 409,
    });
    // A plain save of the live post keeps it live, and records it as published.
    const saved = await update(post, { ...draft('Gone', 'edited'), scheduled_for: at(60) }, at(12));
    expect(saved).toMatchObject({ status: 'published', published_at: at(10), scheduled_for: null });
  });
});

describe('publication rules', () => {
  it('allows an untitled draft but not an untitled publication', async () => {
    expect(await savePost(db, null, draft(''))).toMatchObject({ title: '', slug: 'untitled' });
    await expect(savePost(db, null, { ...draft(' '), action: 'publish' })).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    ['published', { action: 'publish' }],
    ['scheduled', { action: 'schedule', scheduled_for: at(30) }],
  ])('refuses to clear the title of a %s post', async (_status, how) => {
    const post = await savePost(db, null, { ...draft('Named'), ...how }, at(0));
    await expect(update(post, draft(''), at(1))).rejects.toMatchObject({ status: 400, details: { field: 'title' } });
    expect((await getPost(db, post.id, at(2)))!.title).toBe('Named');
  });

  it('refuses to restore an untitled version over a published post', async () => {
    const post = await savePost(db, null, draft(''), at(0));
    const published = await update(post, { ...draft('Now named'), action: 'publish' }, at(1));
    const untitled = (await listRevisions(db, post.id)).find((revision) => revision.title === '')!;
    await expect(restoreRevision(db, post.id, untitled.id, { confirmLive: true }, at(2))).rejects.toMatchObject({ status: 400 });
    expect((await getPost(db, published.id, at(3)))!.title).toBe('Now named');
  });

  it('treats an old "Untitled" placeholder version as untitled when restoring', async () => {
    const post = await savePost(db, null, draft('', 'Early'), at(0));
    const scheduled = await update(post, { ...draft('Planned'), action: 'schedule', scheduled_for: at(60) }, at(1));
    const [early] = (await listRevisions(db, post.id)).filter((revision) => revision.title === '');
    await db.prepare("UPDATE post_revisions SET title = 'Untitled' WHERE id = ?").bind(early.id).run();
    await expect(restoreRevision(db, post.id, early.id, { base: scheduled.updated_at }, at(2))).rejects.toMatchObject({
      status: 400,
      details: { field: 'title' },
    });
    expect((await getPost(db, post.id, at(3)))!.title).toBe('Planned');
    // On a draft it simply comes back without a title.
    const other = await savePost(db, null, draft('Draft'), at(4));
    await db.prepare("UPDATE post_revisions SET title = 'Untitled' WHERE post_id = ?").bind(other.id).run();
    const [revision] = await listRevisions(db, other.id);
    expect((await restoreRevision(db, other.id, revision.id, {}, at(5))).title).toBe('');
  });
});

describe('revisions', () => {
  it('adds one per content change, and none when nothing changed', async () => {
    let post = await savePost(db, null, draft('A'), at(0));
    post = await update(post, draft('A'), at(1));
    post = await update(post, { ...draft('A'), excerpt: 'Only the excerpt' }, at(2));
    expect(await labels(post.id)).toEqual(['save']);
    post = await update(post, { ...draft('A', 'Changed'), action: 'autosave' }, at(3));
    await update(post, { ...draft('A', 'Changed'), action: 'publish' }, at(4));
    expect(await labels(post.id)).toEqual(['publish', 'autosave', 'save']);
  });

  it('merges consecutive autosaves within ten minutes into one revision', async () => {
    let post = await savePost(db, null, draft('A', 'v1'), at(0));
    for (let minute = 1; minute <= 5; minute++) post = await update(post, { ...draft('A', `v${minute + 1}`), action: 'autosave' }, at(minute));
    const [merged, first] = await listRevisions(db, post.id);
    expect([merged.label, first.label]).toEqual(['autosave', 'save']);
    expect(merged).toMatchObject({ created_at: at(1), updated_at: at(5) });
    // Older than the window, or after a manual save: a new revision starts.
    post = await update(post, { ...draft('A', 'later'), action: 'autosave' }, at(1 + AUTOSAVE_MERGE_MS / 60_000));
    post = await update(post, draft('A', 'saved'), at(20));
    await update(post, { ...draft('A', 'after save'), action: 'autosave' }, at(21));
    expect(await labels(post.id)).toEqual(['autosave', 'save', 'autosave', 'autosave', 'save']);
  });

  it('restores an old version as a new revision without changing the status', async () => {
    const post = await savePost(db, null, { ...draft('First', 'one two three'), action: 'publish' }, at(0));
    await update(post, draft('Second', 'four'), at(1));
    const [, first] = await listRevisions(db, post.id);
    const restored = await restoreRevision(db, post.id, first.id, { confirmLive: true }, at(2));
    expect(restored).toMatchObject({ title: 'First', html: '<p>one two three</p>', word_count: 3, status: 'published' });
    expect(await getPost(db, post.id, at(3))).toEqual(restored);
    expect(await labels(post.id)).toEqual(['restore', 'save', 'publish']);
  });

  it('asks before restoring over a live post, checking the status when it restores', async () => {
    const post = await savePost(db, null, { ...draft('Soon', 'one'), action: 'schedule', scheduled_for: at(10) }, at(0));
    const edited = await update(post, draft('Soon', 'two'), at(1));
    const [, first] = await listRevisions(db, post.id);
    // Not live yet: no confirmation needed.
    const restored = await restoreRevision(db, post.id, first.id, {}, at(2));
    expect(restored.status).toBe('scheduled');
    // The history page was opened before the post went live; the restore happens after.
    await expect(restoreRevision(db, post.id, first.id, { base: restored.updated_at }, at(11))).rejects.toMatchObject({
      status: 409,
      details: { code: 'confirm_live' },
    });
    expect(await getVisiblePost(db, 'soon', at(12))).toMatchObject({ html: '<p>one</p>' });
    const confirmed = await restoreRevision(db, post.id, first.id, { confirmLive: true }, at(13));
    expect(confirmed).toMatchObject({ status: 'published', published_at: at(10) });
    expect(edited.status).toBe('scheduled');
  });

  it('will not restore over edits made since the history page loaded', async () => {
    const post = await savePost(db, null, draft('A', 'one'), at(0));
    const [revision] = await listRevisions(db, post.id);
    await update(post, draft('A', 'two'), at(1));
    await expect(restoreRevision(db, post.id, revision.id, { base: post.updated_at }, at(2))).rejects.toMatchObject({ status: 409 });
  });

  it('will not restore a revision of another post', async () => {
    const a = await savePost(db, null, draft('A'));
    const b = await savePost(db, null, draft('B'));
    const [revision] = await listRevisions(db, b.id);
    await expect(restoreRevision(db, a.id, revision.id)).rejects.toMatchObject({ status: 404 });
  });

  it('go away with their post', async () => {
    const post = await savePost(db, null, draft('A'));
    await deletePost(db, post.id);
    expect(await getPost(db, post.id)).toBeNull();
    expect(await listRevisions(db, post.id)).toEqual([]);
  });
});

describe('saving', () => {
  it('needs the version the editor loaded, and refuses to overwrite newer changes', async () => {
    const post = await savePost(db, null, draft('A'), at(0));
    await expect(savePost(db, post.id, draft('B'), at(1))).rejects.toMatchObject({ status: 400 });
    const second = await update(post, draft('B'), at(1));
    const stale = update(post, draft('C'), at(2));
    await expect(stale).rejects.toMatchObject({ status: 409, details: { code: 'conflict', current: { title: 'B' } } });
    expect((await getPost(db, post.id))!.title).toBe('B');
    // Overwriting on purpose means sending the version that won.
    expect((await update(second, draft('C'), at(3))).title).toBe('C');
  });

  it('lets only one of two simultaneous saves win, with only its revision', async () => {
    const post = await savePost(db, null, draft('A'), at(0));
    const results = await Promise.allSettled([update(post, draft('B'), at(1)), update(post, draft('C'), at(1))]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const winner = (await getPost(db, post.id))!.title;
    expect((await listRevisions(db, post.id)).map((revision) => revision.title)).toEqual([winner, 'A']);
  });

  it('gives every save a new version, even within the same millisecond', async () => {
    const post = await savePost(db, null, draft('A'), at(0));
    const again = await update(post, draft('B'), at(0));
    expect(again.updated_at > post.updated_at).toBe(true);
  });

  it('never autosaves over a published post', async () => {
    const post = await savePost(db, null, { ...draft('A'), action: 'publish' });
    await expect(update(post, { ...draft('B'), action: 'autosave' })).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    [{ content: 'text' }, 400],
    [{ content: [paragraph('x'.repeat(900_000))] }, 413],
    [{ cover_url: 'javascript:alert(1)' }, 400],
    [{ cover_url: 'example.com/a.png' }, 400],
    [{ slug: '!!!' }, 400],
    [{ action: 'destroy' }, 400],
  ])('rejects bad input %#', async (body, status) => {
    await expect(savePost(db, null, { title: 'A', ...body })).rejects.toMatchObject({ status });
  });

  it('stores alt text, with an empty one meaning decorative and spaces meaning unwritten', async () => {
    const post = await savePost(db, null, { ...draft('A'), cover_url: '/media/a.png', cover_alt: ' A cat ' });
    expect(post.cover_alt).toBe('A cat');
    const unwritten = await update(post, { ...draft('A'), cover_url: '/media/a.png', cover_alt: '   ' });
    expect(unwritten.cover_alt).toBeNull();
    expect((await update(unwritten, { ...draft('A'), cover_url: '/media/a.png', cover_alt: '' })).cover_alt).toBe('');
  });

  it('emits image sizes recorded at upload', async () => {
    const file = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
    const { url } = await uploadImage(db, storage.bucket, file, { width: '1600', height: '900' });
    const image = { type: 'image', props: { url, alt: 'Chart', previewWidth: 800 } };
    const post = await savePost(db, null, { title: 'A', content: [image] });
    expect(post.html).toContain(`<img src="${url}" alt="Chart" width="800" height="450"`);
  });
});

describe('links', () => {
  it.each([
    ['https://example.com', true],
    ['http://localhost:4321/x', true],
    ['/projects/x', true],
    ['example.com', false],
    ['github.com/foo', false],
    ['not a url', false],
    ['//evil.example', false],
    ['https://nodot', false],
    ['javascript:alert(1)', false],
  ])('%s is a valid website field: %s', (value, ok) => {
    expect(linkTarget(value) !== null).toBe(ok);
  });
});

describe('projects', () => {
  const project = (title: string, status: string, sort_order: number) => ({ title, status, sort_order });

  it('shows only published projects, in order', async () => {
    await saveProject(db, null, project('Second', 'published', 2));
    await saveProject(db, null, project('Hidden', 'draft', 0));
    await saveProject(db, null, project('First', 'published', 1));
    expect((await listPublishedProjects(db)).map((item) => item.title)).toEqual(['First', 'Second']);
    expect(await getPublishedProject(db, 'hidden')).toBeNull();
  });

  it('refuses bare domains, which would become links to /example.com', async () => {
    await expect(saveProject(db, null, { ...project('A', 'draft', 0), url: 'example.com' })).rejects.toMatchObject({
      status: 400,
      details: { field: 'url' },
    });
  });

  it('refuses a stale editor’s save', async () => {
    const created = await saveProject(db, null, project('A', 'draft', 0), at(0));
    const saved = (body: object, base: Project, now: string) => saveProject(db, created.id, { ...body, base_updated_at: base.updated_at }, now);
    await saved({ ...project('B', 'draft', 0), summary: 'from tab one' }, created, at(1));
    await expect(saved(project('C', 'draft', 0), created, at(2))).rejects.toMatchObject({ status: 409 });
    expect(await getProject(db, created.id)).toMatchObject({ title: 'B', summary: 'from tab one' });
  });
});

describe('profile', () => {
  it('keeps a single profile and validates its links', async () => {
    const first = await saveProfile(db, { name: 'A', base_updated_at: '' });
    await saveProfile(db, {
      name: 'B',
      bio: [paragraph('Hi')],
      links: [{ label: 'Mail', href: 'mailto:a@example.com' }],
      base_updated_at: first.updated_at,
    });
    expect(await getProfile(db)).toMatchObject({ name: 'B', bio_html: '<p>Hi</p>', links: [{ label: 'Mail' }] });
    const { updated_at } = await getProfile(db);
    for (const href of ['javascript:x', 'example.com']) {
      await expect(saveProfile(db, { name: 'B', links: [{ label: 'x', href }], base_updated_at: updated_at })).rejects.toMatchObject({
        status: 400,
      });
    }
  });

  it('refuses a stale editor’s save, so two tabs cannot undo each other', async () => {
    const loaded = await saveProfile(db, { name: 'Tony', base_updated_at: '' }, at(0));
    await saveProfile(db, { name: 'Tony', location: 'Singapore', base_updated_at: loaded.updated_at }, at(1));
    await expect(saveProfile(db, { name: 'Tony', headline: 'Hi', base_updated_at: loaded.updated_at }, at(2))).rejects.toMatchObject({
      status: 409,
      details: { current: { location: 'Singapore' } },
    });
    expect((await getProfile(db)).location).toBe('Singapore');
  });
});
