import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  deletePost,
  getPost,
  getVisiblePost,
  listPosts,
  listRevisions,
  listVisiblePosts,
  publishDuePosts,
  restoreRevision,
  savePost,
} from '../src/lib/posts';
import { getPublishedProject, listPublishedProjects, saveProject } from '../src/lib/projects';
import { getProfile, saveProfile } from '../src/lib/profile';
import { paragraph, startStorage } from './helpers';

let storage: Awaited<ReturnType<typeof startStorage>>;
let db: D1Database;
beforeAll(async () => {
  storage = await startStorage();
  db = storage.db;
});
afterAll(() => storage.stop());
beforeEach(async () => {
  await db.batch(['post_revisions', 'posts', 'projects', 'profile'].map((table) => db.prepare(`DELETE FROM ${table}`)));
});

/** Noon on 1 January 2027, plus some minutes. */
const at = (minutes: number) => new Date(Date.UTC(2027, 0, 1, 12, minutes)).toISOString();
const draft = (title: string, body = 'Hello') => ({ title, content: [paragraph(body)] });
const labels = async (id: string) => (await listRevisions(db, id)).map((revision) => revision.label);

describe('slugs', () => {
  it('numbers generated slugs, but refuses a typed one that is taken', async () => {
    expect((await savePost(db, null, draft('Same title'))).slug).toBe('same-title');
    expect((await savePost(db, null, draft('Same title'))).slug).toBe('same-title-2');
    await expect(savePost(db, null, { ...draft('Other'), slug: 'same-title' })).rejects.toMatchObject({ status: 409 });
  });

  it('lets a post keep its own slug', async () => {
    const post = await savePost(db, null, draft('Mine'));
    expect((await savePost(db, post.id, { ...draft('Mine, renamed'), slug: 'mine' })).slug).toBe('mine');
  });
});

describe('visibility', () => {
  it('hides drafts and shows published posts', async () => {
    const post = await savePost(db, null, draft('Post'), at(0));
    expect(await getVisiblePost(db, 'post', at(1))).toBeNull();
    await savePost(db, post.id, { ...draft('Post'), action: 'publish' }, at(2));
    expect(await getVisiblePost(db, 'post', at(3))).toMatchObject({ status: 'published', published_at: at(2) });
    await savePost(db, post.id, { ...draft('Post'), action: 'unpublish' }, at(4));
    expect(await listVisiblePosts(db, 10, at(5))).toEqual([]);
  });

  it('shows a scheduled post from its time on, even before the cron runs', async () => {
    await savePost(db, null, { ...draft('Later'), action: 'schedule', scheduled_for: at(30) }, at(0));
    expect(await getVisiblePost(db, 'later', at(29))).toBeNull();
    expect(await getVisiblePost(db, 'later', at(30))).toMatchObject({ status: 'scheduled' });
    expect(await listVisiblePosts(db, 10, at(30))).toHaveLength(1);
  });

  it('publishes due posts from the cron, dated by their schedule', async () => {
    const due = await savePost(db, null, { ...draft('Due'), action: 'schedule', scheduled_for: at(10) }, at(0));
    await savePost(db, null, { ...draft('Not yet'), action: 'schedule', scheduled_for: at(20) }, at(0));
    expect(await publishDuePosts(db, at(14))).toBe(1);
    expect(await getPost(db, due.id)).toMatchObject({ status: 'published', published_at: at(10), scheduled_for: null });
    expect(await publishDuePosts(db, at(14))).toBe(0);
    expect(await listPosts(db, 'scheduled')).toHaveLength(1);
  });

  it('normalises the scheduled time to UTC and rejects the past', async () => {
    const post = await savePost(
      db,
      null,
      { ...draft('Zoned'), action: 'schedule', scheduled_for: '2027-01-01T21:00:00+08:00' },
      at(0),
    );
    expect(post.scheduled_for).toBe('2027-01-01T13:00:00.000Z');
    for (const scheduled_for of [at(-1), at(0), 'soon', null]) {
      await expect(savePost(db, null, { ...draft('x'), action: 'schedule', scheduled_for }, at(0))).rejects.toMatchObject({ status: 400 });
    }
  });

  it('keeps the first publication date through later edits, and sorts newest first', async () => {
    const old = await savePost(db, null, { ...draft('Old'), action: 'publish' }, at(0));
    await savePost(db, null, { ...draft('New'), action: 'publish' }, at(5));
    await savePost(db, old.id, { ...draft('Old', 'edited') }, at(9));
    expect((await listVisiblePosts(db, 10, at(10))).map((post) => post.title)).toEqual(['New', 'Old']);
    expect(await getPost(db, old.id)).toMatchObject({ status: 'published', published_at: at(0) });
  });
});

describe('revisions', () => {
  it('adds one per content change, and none when nothing changed', async () => {
    const post = await savePost(db, null, draft('A'), at(0));
    await savePost(db, post.id, draft('A'), at(1));
    await savePost(db, post.id, { ...draft('A'), excerpt: 'Only the excerpt' }, at(2));
    expect(await labels(post.id)).toEqual(['save']);
    await savePost(db, post.id, { ...draft('A', 'Changed'), action: 'autosave' }, at(3));
    await savePost(db, post.id, { ...draft('A', 'Changed'), action: 'publish' }, at(4));
    expect(await labels(post.id)).toEqual(['publish', 'autosave', 'save']);
  });

  it('restores an old version as a new revision without changing the status', async () => {
    const post = await savePost(db, null, { ...draft('First', 'one two three'), action: 'publish' }, at(0));
    await savePost(db, post.id, draft('Second', 'four'), at(1));
    const [, first] = await listRevisions(db, post.id);
    const restored = await restoreRevision(db, post.id, first.id, at(2));
    expect(restored).toMatchObject({ title: 'First', html: '<p>one two three</p>', word_count: 3, status: 'published' });
    expect(await getPost(db, post.id)).toEqual(restored);
    expect(await labels(post.id)).toEqual(['restore', 'save', 'publish']);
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
  it('refuses to overwrite changes made elsewhere', async () => {
    const post = await savePost(db, null, draft('A'), at(0));
    await savePost(db, post.id, { ...draft('B'), base_updated_at: at(0) }, at(1));
    await expect(savePost(db, post.id, { ...draft('C'), base_updated_at: at(0) }, at(2))).rejects.toMatchObject({ status: 409 });
  });

  it('never autosaves over a published post', async () => {
    const post = await savePost(db, null, { ...draft('A'), action: 'publish' });
    await expect(savePost(db, post.id, { ...draft('B'), action: 'autosave' })).rejects.toMatchObject({ status: 409 });
  });

  it('allows an untitled draft but not an untitled publication', async () => {
    expect(await savePost(db, null, draft(''))).toMatchObject({ title: 'Untitled', slug: 'untitled' });
    await expect(savePost(db, null, { ...draft(' '), action: 'publish' })).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    [{ content: 'text' }, 400],
    [{ content: [paragraph('x'.repeat(900_000))] }, 413],
    [{ cover_url: 'javascript:alert(1)' }, 400],
    [{ slug: '!!!' }, 400],
    [{ action: 'destroy' }, 400],
  ])('rejects bad input %#', async (body, status) => {
    await expect(savePost(db, null, { title: 'A', ...body })).rejects.toMatchObject({ status });
  });
});

it('shows only published projects, in order', async () => {
  const project = (title: string, status: string, sort_order: number) => ({ title, status, sort_order });
  await saveProject(db, null, project('Second', 'published', 2));
  await saveProject(db, null, project('Hidden', 'draft', 0));
  await saveProject(db, null, project('First', 'published', 1));
  expect((await listPublishedProjects(db)).map((item) => item.title)).toEqual(['First', 'Second']);
  expect(await getPublishedProject(db, 'hidden')).toBeNull();
});

it('keeps a single profile and validates its links', async () => {
  await saveProfile(db, { name: 'A' });
  await saveProfile(db, { name: 'B', bio: [paragraph('Hi')], links: [{ label: 'Mail', href: 'mailto:a@example.com' }] });
  expect(await getProfile(db)).toMatchObject({ name: 'B', bio_html: '<p>Hi</p>', links: [{ label: 'Mail' }] });
  await expect(saveProfile(db, { name: 'B', links: [{ label: 'x', href: 'javascript:x' }] })).rejects.toMatchObject({ status: 400 });
});
