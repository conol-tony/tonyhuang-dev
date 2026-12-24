import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { api, expect, inDays, localInput, paragraph, test, type SavedPost } from './fixtures';

const text = (value: string) => ({ type: 'text', text: value, styles: {} });

test('moving a scheduled post with Update persists the new time', async ({ admin, createPost }) => {
  const post = await createPost({ title: 'Moving day', action: 'schedule', scheduled_for: inDays(2) });
  const later = localInput(inDays(5));

  await admin.goto(`/admin/posts/${post.id}`);
  await expect(admin.getByText('Confirmed: goes live')).toBeVisible();
  await admin.getByLabel('Goes live at').fill(later);
  await expect(admin.getByText('Press Update to move it')).toBeVisible();
  await admin.getByRole('button', { name: 'Update' }).click();
  await expect(admin.getByText('Confirmed: goes live')).toBeVisible();

  await admin.reload();
  await expect(admin.getByLabel('Goes live at')).toHaveValue(later);
  await expect(admin.locator('.badge')).toHaveText('scheduled');
});

test('a scheduled post that is due shows as published, and restoring it asks first', async ({ admin, site, createPost }) => {
  const post = await createPost({ title: 'Due soon', action: 'schedule', scheduled_for: inDays(1) });
  await api(admin.request, site.url, 'PUT', `/api/admin/posts/${post.id}`, {
    title: 'Due soon, revised',
    slug: post.slug,
    content: [paragraph('Second version.')],
    action: 'save',
    scheduled_for: post.scheduled_for,
    base_updated_at: post.updated_at,
  });

  // Open the first version while the post is still in the future…
  const [first] = (
    await site.db.prepare('SELECT id FROM post_revisions WHERE post_id = ? ORDER BY created_at').bind(post.id).all<{ id: string }>()
  ).results;
  await admin.goto(`/admin/posts/${post.id}/history?v=${first.id}`);
  const restore = admin.getByRole('button', { name: 'Restore this version' });
  await expect(restore).toBeVisible();

  // …then its time passes before Restore is pressed.
  await site.db.prepare('UPDATE posts SET scheduled_for = ? WHERE id = ?').bind(inDays(-1 / 24), post.id).run();
  const asked = new Promise<string>((resolve) =>
    admin.once('dialog', (dialog) => {
      resolve(dialog.message());
      void dialog.accept();
    }),
  );
  await restore.click();
  expect(await asked).toMatch(/live/i);
  await expect(admin).toHaveURL(new RegExp(`/admin/posts/${post.id}/history$`));

  const response = await admin.goto(`/blog/${post.slug}`);
  expect(response?.status()).toBe(200);
  await expect(admin.locator('h1')).toHaveText('Due soon');

  await admin.goto('/admin');
  const row = admin.locator('li, tr').filter({ hasText: 'Due soon' }).first();
  await expect(row.locator('.badge')).toHaveText('published');
});

test('code is highlighted the same in the editor, the preview and the published post', async ({ admin, createPost }) => {
  const post = await createPost({
    title: 'Highlighted code',
    action: 'publish',
    content: [
      { type: 'codeBlock', props: { language: 'typescript' }, content: [text('const answer = 42;')] },
      { type: 'codeBlock', props: { language: 'text' }, content: [text('const plain = 1;')] },
    ],
  });
  const color = (selector: string) =>
    admin.locator(selector).filter({ hasText: 'const' }).first().evaluate((node) => getComputedStyle(node).color);

  await admin.goto(`/blog/${post.slug}`);
  await expect(admin.locator('pre .token-keyword').first()).toHaveText(/^const/);
  await expect(admin.locator('pre').nth(1).locator('span')).toHaveCount(0);
  const published = await color('pre .token-keyword');
  expect(published).not.toBe(await color('pre code'));

  await admin.goto(`/admin/posts/${post.id}/preview`);
  await expect(admin.locator('pre .token-keyword').first()).toBeVisible();

  await admin.goto(`/admin/posts/${post.id}`);
  await expect(admin.locator('.bn-editor pre span').filter({ hasText: 'const' }).first()).toBeVisible();
  expect(await color('.bn-editor pre span')).toBe(published);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the editor does not scroll sideways, whatever the content', async ({ admin, createPost }) => {
    const long = 'a-very-long-unbroken-identifier-'.repeat(8);
    const post = await createPost({
      title: `A rather long title that keeps going ${long}`,
      content: [
        paragraph(`See ${long}`),
        { type: 'codeBlock', props: { language: 'text' }, content: [text(`const value = "${long}";`)] },
        {
          type: 'table',
          content: { type: 'tableContent', rows: [{ cells: [[text(long)], [text(long)], [text(long)]] }] },
        },
      ],
    });
    await admin.goto(`/admin/posts/${post.id}`);
    await expect(admin.locator('.bn-editor')).toBeVisible();
    await expect(admin.locator('pre').first()).toBeVisible();

    const widths = await admin.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      title: document.querySelector('.title-input')!.getBoundingClientRect().right,
    }));
    expect(widths.page).toBeLessThanOrEqual(390);
    expect(widths.title).toBeLessThanOrEqual(390);
  });

  test('a save error stays in view after scrolling down to the field', async ({ admin, createPost }) => {
    const post = await createPost({ title: 'Long enough to scroll', content: Array.from({ length: 30 }, (_, i) => paragraph(`Paragraph ${i}.`)) });
    await admin.goto(`/admin/posts/${post.id}`);
    const cover = admin.getByLabel('Cover image');
    await cover.fill('not a url');
    await admin.getByRole('button', { name: 'Save draft' }).click();
    await expect(admin.getByRole('alert')).toBeInViewport();
    await expect(cover).toHaveAttribute('aria-invalid', 'true');
  });

  test('the post list and history fit a long unbroken title', async ({ admin, createPost }) => {
    const post = await createPost({ title: 'x'.repeat(250) });
    for (const path of ['/admin', `/admin/posts/${post.id}/history`]) {
      await admin.goto(path);
      expect(await admin.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
    }
    await admin.goto('/admin');
    await expect(admin.locator('.rows li').filter({ hasText: 'xxxx' }).locator('.badge')).toBeInViewport();
  });
});

test('a second editor gets a conflict instead of overwriting, and can choose to overwrite', async ({ admin, createPost }) => {
  const post = await createPost({ title: 'Two tabs' });
  const other = await admin.context().newPage();
  await admin.goto(`/admin/posts/${post.id}`);
  await other.goto(`/admin/posts/${post.id}`);

  await admin.getByLabel('Title', { exact: true }).fill('Two tabs, first');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await other.getByLabel('Title', { exact: true }).fill('Two tabs, second');
  await other.getByRole('button', { name: 'Save draft' }).click();
  const problem = other.getByRole('alert');
  await expect(problem).toContainText(/changed/i);
  await expect(problem.getByRole('button', { name: 'Save mine as a new draft' })).toBeVisible();

  await problem.getByRole('button', { name: /Overwrite/ }).click();
  await expect(problem).toBeHidden();
  await admin.reload();
  await expect(admin.getByLabel('Title', { exact: true })).toHaveValue('Two tabs, second');
});

test('publishing waits for an image upload to finish', async ({ admin, createPost }) => {
  const post = await createPost({ title: 'With a cover' });
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await admin.route('**/api/admin/media', async (route) => {
    await released;
    await route.continue();
  });

  await admin.goto(`/admin/posts/${post.id}`);
  const publish = admin.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeEnabled();
  await admin.locator('aside input[type=file]').setInputFiles({
    name: 'cover.png',
    mimeType: 'image/png',
    buffer: readFileSync('public/og.png'),
  });
  await expect(admin.getByText('Uploading image… saving waits for it.')).toBeVisible();
  await expect(publish).toBeDisabled();

  release();
  await expect(publish).toBeEnabled();
  await expect(admin.getByLabel('Cover image')).toHaveValue(/^\/media\//);
  await publish.click();
  await expect(admin.locator('.badge')).toHaveText('published');
});

test('fixing an invalid field lets autosave carry on', async ({ admin, site, createPost }) => {
  const post: SavedPost = await createPost({ title: 'Draft with a bad link' });
  await admin.goto(`/admin/posts/${post.id}`);
  await admin.getByLabel('Cover image').fill('not a url');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('alert')).toBeVisible();

  await admin.getByLabel('Cover image').fill('https://example.com/cover.jpg');
  await expect(admin.getByRole('alert')).toBeHidden();
  // Autosave runs ten seconds after the last edit.
  await expect
    .poll(async () => (await site.db.prepare('SELECT cover_url FROM posts WHERE id = ?').bind(post.id).first<{ cover_url: string }>())?.cover_url, {
      timeout: 20_000,
    })
    .toBe('https://example.com/cover.jpg');
});

test('cover and inline image alt text can be edited, cleared, or marked decorative', async ({ admin, site, createPost }) => {
  const uploadRes = await admin.request.post('/api/admin/media', {
    headers: { origin: site.url },
    multipart: {
      file: { name: 'inline.png', mimeType: 'image/png', buffer: readFileSync('public/og.png') },
      width: '1200',
      height: '630',
    },
  });
  const { url: imgUrl } = (await uploadRes.json()) as { url: string };
  const post = await createPost({
    title: 'Images with alt text',
    action: 'publish',
    cover_url: imgUrl,
    content: [{ type: 'image', props: { url: imgUrl, caption: 'Visible caption' } }],
  });

  await admin.goto(`/admin/posts/${post.id}`);
  const altInput = admin.getByLabel('Alt text');
  const decorative = admin.getByLabel('Decorative, no description needed');
  await altInput.fill('First draft alt');
  // Clearing the input must leave it enabled and unchecked (not silently flip to decorative).
  await altInput.fill('');
  await expect(altInput).toBeEnabled();
  await expect(decorative).not.toBeChecked();
  await altInput.fill('Cover description');

  // Set inline image alt text via the BlockNote formatting toolbar.
  await admin.locator('.bn-editor img').first().click();
  await admin.getByRole('button', { name: /Alt text/i }).click();
  const inlineAlt = admin.locator('.alt-popover input:not([type="checkbox"])');
  await inlineAlt.fill('Inline diagram');
  await inlineAlt.press('Enter');

  await admin.getByRole('button', { name: 'Update' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await admin.goto(`/blog/${post.slug}`);
  await expect(admin.locator('img.cover')).toHaveAttribute('alt', 'Cover description');
  await expect(admin.locator('img.cover')).toHaveAttribute('width', '1200');
  await expect(admin.locator('.prose img').first()).toHaveAttribute('alt', 'Inline diagram');
  await expect(admin.locator('.prose img').first()).toHaveAttribute('width', '1200');
  await expect(admin.locator('.prose img').first()).toHaveAttribute('height', '630');
});

test('project and profile editors keep local backups across a reload', async ({ admin, site }) => {
  const project = await api<{ id: string }>(admin.request, site.url, 'POST', '/api/admin/projects', {
    title: 'Backup project',
    status: 'draft',
    sort_order: 10,
    content: [],
  });
  await admin.goto(`/admin/projects/${project.id}`);
  await admin.getByLabel('Summary').fill('Unsaved project summary');
  await admin.waitForTimeout(1000);
  admin.once('dialog', (dialog) => void dialog.accept());
  await admin.reload();
  await expect(admin.locator('.problem.recovery')).toBeVisible();
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Summary')).toHaveValue('Unsaved project summary');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await admin.goto('/admin/profile');
  await admin.getByLabel('Location').fill('Unsaved city');
  await admin.waitForTimeout(1000);
  admin.once('dialog', (dialog) => void dialog.accept());
  await admin.reload();
  await expect(admin.locator('.problem.recovery')).toBeVisible();
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Location')).toHaveValue('Unsaved city');
  await admin.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
});

const PREFIX = 'tonyhuang.dev/backup/';
/** The unsaved copies this browser holds for a document, e.g. `post/<id>`. */
const backups = (page: Page, document: string) =>
  page.evaluate((prefix) => Object.keys(localStorage).filter((key) => key.startsWith(prefix)), `${PREFIX}${document}/`);

test('recovered edits made on an older version ask before replacing newer work', async ({ admin, site, createPost }) => {
  const post = await createPost({ title: 'Original title' });
  const stale = await admin.context().newPage();
  await stale.goto(`/admin/posts/${post.id}`);
  await stale.getByLabel('Excerpt').fill('Excerpt from the old tab');
  await expect.poll(() => backups(stale, `post/${post.id}`)).toHaveLength(1);
  await stale.close();

  await admin.goto(`/admin/posts/${post.id}`);
  await admin.getByLabel('Title', { exact: true }).fill('Newer title');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  const reopened = await admin.context().newPage();
  await reopened.goto(`/admin/posts/${post.id}`);
  await reopened.getByRole('button', { name: 'Bring them back' }).click();
  await expect(reopened.getByLabel('Excerpt')).toHaveValue('Excerpt from the old tab');
  const problem = reopened.getByRole('alert').filter({ hasText: 'older version' });
  await expect(problem).toBeVisible();

  // No autosave and no ordinary save while the choice is open.
  await expect(reopened.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await expect(reopened.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await expect(reopened.getByRole('status').filter({ hasText: 'Choose which version to keep' })).toBeVisible();
  await reopened.waitForTimeout(12_000);
  const title = async () => (await site.db.prepare('SELECT title FROM posts WHERE id = ?').bind(post.id).first<{ title: string }>())!.title;
  expect(await title()).toBe('Newer title');

  reopened.once('dialog', (dialog) => void dialog.accept());
  await reopened.getByRole('alert').getByRole('button', { name: 'Load theirs' }).click();
  await expect(reopened.getByLabel('Title', { exact: true })).toHaveValue('Newer title');
  await expect.poll(() => backups(reopened, `post/${post.id}`)).toHaveLength(0);
});

test('saving in one tab keeps the unsaved copy of another', async ({ admin, createPost }) => {
  const post = await createPost({ title: 'Shared' });
  const other = await admin.context().newPage();
  await admin.goto(`/admin/posts/${post.id}`);
  await other.goto(`/admin/posts/${post.id}`);
  await other.getByLabel('Excerpt').fill('Not saved yet');
  await expect.poll(() => backups(other, `post/${post.id}`)).toHaveLength(1);

  await admin.getByLabel('Tags').fill('saved');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await admin.waitForTimeout(1000);
  // Only the saving tab's own copy is gone.
  expect(await backups(other, `post/${post.id}`)).toHaveLength(1);

  // Two new posts keep two copies.
  await admin.goto('/admin/posts/new');
  await other.goto('/admin/posts/new');
  await admin.getByLabel('Title', { exact: true }).fill('First new post');
  await other.getByLabel('Title', { exact: true }).fill('Second new post');
  await expect.poll(() => backups(admin, 'post/new')).toHaveLength(2);
});

test('a custom slug on a new post comes back with recovered edits', async ({ admin }) => {
  await admin.goto('/admin/posts/new');
  await admin.getByLabel('Title', { exact: true }).fill('A title');
  await admin.getByLabel('Slug').fill('my-own-address');
  await expect.poll(() => backups(admin, 'post/new')).toHaveLength(1);
  admin.once('dialog', (dialog) => void dialog.accept());
  await admin.reload();
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Slug')).toHaveValue('my-own-address');
  await admin.getByLabel('Title', { exact: true }).fill('A different title');
  await expect(admin.getByLabel('Slug')).toHaveValue('my-own-address');
});

test('edits to the time and slug made while Update is saving are kept', async ({ admin, site, createPost }) => {
  const post = await createPost({ title: 'In flight', action: 'schedule', scheduled_for: inDays(20) });
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await admin.route(`**/api/admin/posts/${post.id}`, async (route) => {
    await released;
    await route.continue();
  });
  await admin.goto(`/admin/posts/${post.id}`);
  await admin.getByRole('button', { name: 'Update' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saving' })).toBeVisible();

  const later = localInput(inDays(22));
  await admin.getByLabel('Goes live at').fill(later);
  await admin.getByLabel('Slug').fill('new-address');
  await admin.getByLabel('Excerpt').fill('Typed while saving');
  release();
  await expect(admin.getByRole('status').filter({ hasText: 'Unsaved changes' })).toBeVisible();
  await expect(admin.getByLabel('Goes live at')).toHaveValue(later);
  await expect(admin.getByLabel('Slug')).toHaveValue('new-address');
  await expect(admin.getByText('Press Update to move it')).toBeVisible();

  await admin.getByRole('button', { name: 'Update' }).click();
  await expect(admin.getByText('Confirmed: goes live')).toBeVisible();
  const saved = (await site.db.prepare('SELECT slug, scheduled_for, excerpt FROM posts WHERE id = ?').bind(post.id).first<Record<string, string>>())!;
  expect([saved.slug, localInput(saved.scheduled_for), saved.excerpt]).toEqual(['new-address', later, 'Typed while saving']);
});

test('a duplicate long title shows its shortened -2 slug after saving', async ({ admin, createPost }) => {
  const longTitle = 'z'.repeat(100);
  await createPost({ title: longTitle });
  await admin.goto('/admin/posts/new');
  await admin.getByLabel('Title', { exact: true }).fill(longTitle);
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expect(admin.getByLabel('Slug')).toHaveValue(`${'z'.repeat(78)}-2`);
});

interface PostDraft {
  title?: string;
  excerpt?: string;
  slug?: string;
}

/** Puts an unsaved copy of a post in this browser, as a crashed or other tab would leave it. */
async function plant(page: Page, document: string, base: string, draft: PostDraft, id: string = crypto.randomUUID()) {
  const key = `${PREFIX}${document}/${id}`;
  const value = {
    form: { title: draft.title ?? '', slug: draft.slug ?? '', excerpt: draft.excerpt ?? '', tags: '', cover_url: '', cover_alt: null },
    content: [paragraph('Planted body.')],
    scheduledFor: '',
    autoSlug: !draft.slug,
  };
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify({ value, base, savedAt: new Date().toISOString() })]);
  return key;
}

const row = (site: { db: D1Database }, id: string) =>
  site.db.prepare('SELECT title, excerpt, cover_url, updated_at FROM posts WHERE id = ?').bind(id).first<Record<string, string>>();

test('an open recovery conflict blocks every ordinary save, and a validation error does not lift it', async ({ admin, site, createPost }) => {
  const post = await createPost({ title: 'Saved title' });
  const newer = await api<SavedPost>(admin.request, site.url, 'PUT', `/api/admin/posts/${post.id}`, {
    title: 'Saved title',
    slug: post.slug,
    content: [paragraph('A newer paragraph.')],
    base_updated_at: post.updated_at,
  });
  await admin.goto('/admin');
  await plant(admin, `post/${post.id}`, post.updated_at, { title: 'Old tab title', slug: post.slug });
  await admin.goto(`/admin/posts/${post.id}`);
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  const conflict = admin.getByRole('alert').filter({ hasText: 'older version' });
  await expect(conflict).toBeVisible();
  for (const name of ['Save draft', 'Publish', 'Schedule']) await expect(admin.getByRole('button', { name, exact: true })).toBeDisabled();

  // A server-side validation error from the explicit overwrite leaves the conflict in place…
  await admin.getByLabel('Cover image').fill('not a url');
  await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect(admin.getByRole('alert').filter({ hasText: 'cover image URL' })).toBeVisible();
  await expect(conflict).toBeVisible();
  // …and fixing it does not start autosave.
  await admin.getByLabel('Cover image').fill('https://example.com/cover.jpg');
  await admin.waitForTimeout(12_000);
  expect(await row(site, post.id)).toMatchObject({ title: 'Saved title', cover_url: null, updated_at: newer.updated_at });
  await expect(conflict).toBeVisible();

  // Only the explicit choice writes.
  await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect(conflict).toBeHidden();
  expect(await row(site, post.id)).toMatchObject({ title: 'Old tab title', cover_url: 'https://example.com/cover.jpg' });
});

test('the project and profile editors block saving while a recovery conflict is open', async ({ admin, site }) => {
  const project = await api<{ id: string; updated_at: string; title: string }>(admin.request, site.url, 'POST', '/api/admin/projects', {
    title: 'Live project',
    status: 'published',
    content: [],
  });
  await api(admin.request, site.url, 'PUT', `/api/admin/projects/${project.id}`, {
    title: 'Live project, renamed',
    status: 'published',
    content: [],
    base_updated_at: project.updated_at,
  });
  await admin.goto('/admin');
  const form = { title: 'Old project tab', slug: '', summary: '', url: '', repo_url: '', image_url: '', image_alt: null, tags: '', sort_order: '0' };
  await admin.evaluate(
    ([k, v]) => localStorage.setItem(k, v),
    [`${PREFIX}project/${project.id}/x`, JSON.stringify({ value: { form, content: [] }, base: project.updated_at, savedAt: new Date().toISOString() })],
  );
  await admin.goto(`/admin/projects/${project.id}`);
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByRole('alert').filter({ hasText: 'older version' })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Update' })).toBeDisabled();
  await expect(admin.getByRole('button', { name: 'Unpublish' })).toBeDisabled();

  const stored = () => site.db.prepare('SELECT * FROM profile WHERE id = 1').first<Record<string, string>>();
  const profile = (await stored())!;
  const saved = await api<{ updated_at: string }>(admin.request, site.url, 'PUT', '/api/admin/profile', {
    name: profile.name,
    headline: 'Newer headline',
    location: profile.location,
    avatar_url: profile.avatar_url,
    links: JSON.parse(profile.links),
    bio: JSON.parse(profile.bio_json),
    base_updated_at: profile.updated_at,
  });
  const stale = { name: 'Old name', headline: '', location: '', avatar_url: '', links: [] };
  await admin.evaluate(
    ([k, v]) => localStorage.setItem(k, v),
    [`${PREFIX}profile/x`, JSON.stringify({ value: { form: stale, bio: [] }, base: profile.updated_at, savedAt: new Date().toISOString() })],
  );
  await admin.goto('/admin/profile');
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByRole('alert').filter({ hasText: 'older version' })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect((await stored())!.updated_at).toBe(saved.updated_at);
});

test('a copy that changed after it was offered is not replaced by the old snapshot', async ({ admin, createPost }) => {
  const post = await createPost({ title: 'Prompted' });
  await admin.goto('/admin');
  const key = await plant(admin, `post/${post.id}`, post.updated_at, { title: 'Older snapshot', slug: post.slug });
  await admin.goto(`/admin/posts/${post.id}`);
  await expect(admin.locator('.recovery')).toContainText('Older snapshot');

  // The other tab writes a newer copy under the same key. A write from this page fires no storage event,
  // so the prompt still shows the old snapshot when it is accepted.
  await plant(admin, `post/${post.id}`, post.updated_at, { title: 'Newer snapshot', slug: post.slug }, key.split('/').pop());
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Title', { exact: true })).toHaveValue('Prompted');
  await expect(admin.locator('.recovery')).toContainText('Newer snapshot');
  expect(await admin.evaluate((k) => JSON.parse(localStorage.getItem(k)!).value.form.title, key)).toBe('Newer snapshot');

  // Discarding is checked the same way.
  await plant(admin, `post/${post.id}`, post.updated_at, { title: 'Newest snapshot', slug: post.slug }, key.split('/').pop());
  await admin.getByRole('button', { name: 'Discard' }).click();
  expect(await admin.evaluate((k) => JSON.parse(localStorage.getItem(k)!).value.form.title, key)).toBe('Newest snapshot');

  // A copy written by another tab shows up in the prompt straight away.
  const other = await admin.context().newPage();
  await other.goto('/admin');
  await plant(other, `post/${post.id}`, post.updated_at, { title: 'From the other tab', slug: post.slug }, key.split('/').pop());
  await expect(admin.locator('.recovery')).toContainText('From the other tab');
});

test('bringing a copy back keeps the unsaved work it replaces', async ({ admin, createPost }) => {
  const post = await createPost({ title: 'Two copies' });
  await admin.goto('/admin');
  await plant(admin, `post/${post.id}`, post.updated_at, { title: 'From another tab', slug: post.slug });
  await admin.goto(`/admin/posts/${post.id}`);
  await expect(admin.locator('.recovery')).toContainText('From another tab');
  await admin.getByLabel('Title', { exact: true }).fill('Typed here');
  await expect.poll(() => backups(admin, `post/${post.id}`)).toHaveLength(2);

  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Title', { exact: true })).toHaveValue('From another tab');
  await expect(admin.locator('.recovery')).toContainText('Typed here');
  await expect.poll(() => backups(admin, `post/${post.id}`)).toHaveLength(2);

  // And back again.
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Title', { exact: true })).toHaveValue('Typed here');
  await expect(admin.locator('.recovery')).toContainText('From another tab');
});

test('a slow save that leaves newer edits restamps their copy with the saved version', async ({ admin, site, createPost }) => {
  const post = await createPost({ title: 'Slow save' });
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await admin.route(`**/api/admin/posts/${post.id}`, async (route) => {
    await released;
    await route.continue();
  });
  await admin.goto(`/admin/posts/${post.id}`);
  await admin.getByLabel('Title', { exact: true }).fill('Slow save, edited');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await admin.getByLabel('Excerpt').fill('Typed while saving');
  const copy = async () => {
    const [key] = await backups(admin, `post/${post.id}`);
    return key ? await admin.evaluate((k) => JSON.parse(localStorage.getItem(k)!), key) : null;
  };
  await expect.poll(async () => (await copy())?.value.form.excerpt).toBe('Typed while saving');
  expect((await copy()).base).toBe(post.updated_at);

  release();
  await expect(admin.getByRole('status').filter({ hasText: 'Unsaved changes' })).toBeVisible();
  const saved = (await row(site, post.id))!;
  expect(saved.title).toBe('Slow save, edited');
  await expect.poll(async () => (await copy())?.base).toBe(saved.updated_at);

  // Reopening offers the excerpt without a conflict.
  admin.once('dialog', (dialog) => void dialog.accept());
  await admin.reload();
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Excerpt')).toHaveValue('Typed while saving');
  await expect(admin.getByRole('alert').filter({ hasText: 'older version' })).toHaveCount(0);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`a maximum-length unbroken slug fits the editor at ${viewport.width}px`, async ({ admin, createPost }) => {
    await admin.setViewportSize(viewport);
    const post = await createPost({ title: 'Long slug', slug: `w${viewport.width}`.padEnd(80, 'q') });
    await admin.goto(`/admin/posts/${post.id}`);
    await expect(admin.getByLabel('Slug')).toHaveValue(`w${viewport.width}`.padEnd(80, 'q'));
    expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    const aside = await admin.locator('aside').boundingBox();
    expect(aside!.x + aside!.width).toBeLessThanOrEqual(viewport.width);
  });
}

test('a second overwrite, after the post went live elsewhere, asks before putting recovered edits live', async ({ admin, site, createPost }) => {
  const post = await createPost({ title: 'Quiet draft' });
  const newer = await api<SavedPost>(admin.request, site.url, 'PUT', `/api/admin/posts/${post.id}`, {
    title: 'Quiet draft',
    slug: post.slug,
    content: [paragraph('Current paragraph.')],
    base_updated_at: post.updated_at,
  });
  await admin.goto('/admin');
  await plant(admin, `post/${post.id}`, post.updated_at, { title: 'PRIVATE NOTES', slug: post.slug });
  await admin.goto(`/admin/posts/${post.id}`);
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  const conflict = admin.getByRole('alert').filter({ hasText: 'older version' });
  await expect(conflict).toBeVisible();

  // Another tab publishes the saved version.
  await api(admin.request, site.url, 'PUT', `/api/admin/posts/${post.id}`, {
    title: 'Quiet draft',
    slug: post.slug,
    content: [paragraph('Current paragraph.')],
    action: 'publish',
    base_updated_at: newer.updated_at,
  });
  await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
  const moved = admin.getByRole('alert').filter({ hasText: 'is now published' });
  await expect(moved).toBeVisible();
  await expect(admin.locator('.badge')).toHaveText('published');

  const live = async () => (await (await admin.request.get(`/blog/${post.slug}`)).text()).includes('PRIVATE NOTES');
  let asked = '';
  admin.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  await moved.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect.poll(() => asked).toMatch(/live/);
  await admin.waitForTimeout(500);
  expect((await row(site, post.id))!.title).toBe('Quiet draft');
  expect(await live()).toBe(false);

  admin.once('dialog', (dialog) => void dialog.accept());
  await moved.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect(moved).toBeHidden();
  expect((await row(site, post.id))!.title).toBe('PRIVATE NOTES');
});

test('recovery waits while a save is in flight, in every editor', async ({ admin, site, createPost }) => {
  /** Holds requests to `url` until the returned function is called. */
  const hold = async (url: string) => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await admin.route(url, async (route) => {
      await released;
      await route.continue();
    });
    return release;
  };
  const recovery = admin.locator('.recovery');

  // Post: the earlier save finishing must not settle a conflict opened afterwards.
  const post = await createPost({ title: 'Saving post' });
  await admin.goto('/admin');
  await plant(admin, `post/${post.id}`, '2000-01-01T00:00:00.000Z', { title: 'Old copy', slug: post.slug });
  let release = await hold(`**/api/admin/posts/${post.id}`);
  await admin.goto(`/admin/posts/${post.id}`);
  await admin.getByLabel('Excerpt').fill('Being saved');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(recovery.getByRole('button', { name: 'Bring them back' })).toBeDisabled();
  await expect(recovery.getByRole('button', { name: 'Discard' })).toBeDisabled();
  release();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await recovery.getByRole('button', { name: 'Bring them back' }).click();
  const conflict = admin.getByRole('alert').filter({ hasText: 'older version' });
  await expect(conflict).toBeVisible();
  await admin.waitForTimeout(12_000);
  await expect(conflict).toBeVisible();
  expect((await row(site, post.id))!.title).toBe('Saving post');

  // Project.
  const project = await api<{ id: string; updated_at: string }>(admin.request, site.url, 'POST', '/api/admin/projects', {
    title: 'Saving project',
    status: 'draft',
    content: [],
  });
  const form = { title: 'Old project copy', slug: '', summary: '', url: '', repo_url: '', image_url: '', image_alt: null, tags: '', sort_order: '0' };
  await admin.evaluate(
    ([k, v]) => localStorage.setItem(k, v),
    [`${PREFIX}project/${project.id}/x`, JSON.stringify({ value: { form, content: [] }, base: '2000-01-01', savedAt: new Date().toISOString() })],
  );
  release = await hold(`**/api/admin/projects/${project.id}`);
  await admin.goto(`/admin/projects/${project.id}`);
  await admin.getByLabel('Summary').fill('Being saved');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(recovery.getByRole('button', { name: 'Bring them back' })).toBeDisabled();
  release();
  await expect(recovery.getByRole('button', { name: 'Bring them back' })).toBeEnabled();
  await recovery.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByRole('alert').filter({ hasText: 'older version' })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Save draft' })).toBeDisabled();

  // Profile.
  const stale = { name: 'Old name', headline: '', location: '', avatar_url: '', links: [] };
  await admin.evaluate(
    ([k, v]) => localStorage.setItem(k, v),
    [`${PREFIX}profile/x`, JSON.stringify({ value: { form: stale, bio: [] }, base: '2000-01-01', savedAt: new Date().toISOString() })],
  );
  release = await hold('**/api/admin/profile');
  await admin.goto('/admin/profile');
  await admin.getByLabel('Headline').fill('Being saved');
  await admin.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(recovery.getByRole('button', { name: 'Bring them back' })).toBeDisabled();
  release();
  await expect(recovery.getByRole('button', { name: 'Bring them back' })).toBeEnabled();
  await recovery.getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByRole('alert').filter({ hasText: 'older version' })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
});

test('an out-of-date tab does not delete another tab\'s copy that happens to match it', async ({ admin }) => {
  await admin.goto('/admin/profile');
  const other = await admin.context().newPage();
  await other.goto('/admin/profile');
  const original = await other.getByLabel('Location').inputValue();
  await other.getByLabel('Location').fill('Somewhere else');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(other.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // Back to what the first tab still shows, unsaved.
  await other.getByLabel('Location').fill(original);
  await expect.poll(() => backups(other, 'profile')).toHaveLength(1);
  await admin.waitForTimeout(1500);
  expect(await backups(other, 'profile')).toHaveLength(1);

  other.once('dialog', (dialog) => void dialog.accept());
  await other.reload();
  await other.getByRole('button', { name: 'Bring them back' }).click();
  await expect(other.getByLabel('Location')).toHaveValue(original);
});

test('every copy can be reached, oldest included', async ({ admin, createPost }) => {
  const post = await createPost({ title: 'Three copies' });
  await admin.goto('/admin');
  for (const title of ['Copy one', 'Copy two', 'Copy three']) {
    await plant(admin, `post/${post.id}`, post.updated_at, { title, slug: post.slug });
    await admin.waitForTimeout(20);
  }
  await admin.goto(`/admin/posts/${post.id}`);
  const items = admin.locator('.recovery-list li');
  await expect(items).toHaveCount(3);
  await items.filter({ hasText: 'Copy one' }).getByRole('button', { name: 'Bring them back' }).click();
  await expect(admin.getByLabel('Title', { exact: true })).toHaveValue('Copy one');
  await expect(items).toHaveCount(2);

  // The editor had no unsaved work of its own, so nothing new joins the list.
  await admin.getByRole('button', { name: 'Discard all' }).click();
  await expect(admin.locator('.recovery')).toHaveCount(0);
});

test('a changed long title drops the slug confirmed for the old one', async ({ admin, createPost }) => {
  const title = 'k'.repeat(80);
  await createPost({ title });
  await admin.goto('/admin/posts/new');
  await admin.getByLabel('Title', { exact: true }).fill(title);
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expect(admin.getByLabel('Slug')).toHaveValue(`${'k'.repeat(78)}-2`);

  const changed = `${'k'.repeat(78)}mm`;
  await admin.getByLabel('Title', { exact: true }).fill(changed);
  await expect(admin.getByLabel('Slug')).toHaveValue(changed);
  await expect(admin.getByText('(confirmed when saved)')).toBeVisible();
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expect(admin.getByLabel('Slug')).toHaveValue(changed);
});

const isLive = async (page: Page, path: string) => (await (await page.request.get(path)).text()).includes('PRIVATE NOTES');

for (const width of [390, 1440]) {
  for (const how of ['a manual save', 'an autosave'] as const) {
    test(`${how} that meets a publication from another tab shows it, and asks before going live (${width}px)`, async ({ admin, site, createPost }) => {
      await admin.setViewportSize({ width, height: 900 });
      const post = await createPost({ title: `Private, ${how}, ${width}` });
      await admin.goto(`/admin/posts/${post.id}`);
      await admin.getByLabel('Excerpt').fill('PRIVATE NOTES');
      await expect.poll(() => backups(admin, `post/${post.id}`)).toHaveLength(1);

      // Another tab publishes the version this one opened.
      await api(admin.request, site.url, 'PUT', `/api/admin/posts/${post.id}`, {
        title: post.title,
        slug: post.slug,
        content: [paragraph('Public paragraph.')],
        action: 'publish',
        base_updated_at: post.updated_at,
      });
      if (how === 'a manual save') await admin.getByRole('button', { name: 'Save draft' }).click();
      const conflict = admin.getByRole('alert').filter({ hasText: 'now published' });
      await expect(conflict).toBeVisible({ timeout: 20_000 });
      await expect(admin.locator('.badge')).toHaveText('published');
      await expect(admin.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
      await expect(admin.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);
      await expect(admin.getByLabel('Excerpt')).toHaveValue('PRIVATE NOTES');

      // Update is no way around the choice, and the copy kept here still counts as made on the older version.
      await admin.getByRole('button', { name: 'Update' }).click();
      await admin.waitForTimeout(1000);
      await expect(conflict).toBeVisible();
      expect(await isLive(admin, `/blog/${post.slug}`)).toBe(false);
      const [key] = await backups(admin, `post/${post.id}`);
      expect(await admin.evaluate((k) => JSON.parse(localStorage.getItem(k)!).base, key)).toBe(post.updated_at);

      let asked = '';
      admin.once('dialog', (dialog) => {
        asked = dialog.message();
        void dialog.dismiss();
      });
      await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
      await expect.poll(() => asked).toMatch(/live/);
      await admin.waitForTimeout(500);
      expect(await isLive(admin, `/blog/${post.slug}`)).toBe(false);

      admin.once('dialog', (dialog) => void dialog.accept());
      await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
      await expect(conflict).toBeHidden();
      expect(await isLive(admin, `/blog/${post.slug}`)).toBe(true);
    });
  }
}

test('a project save that meets a publication from another tab shows it, and asks before going live', async ({ admin, site }) => {
  const project = await api<{ id: string; slug: string; updated_at: string }>(admin.request, site.url, 'POST', '/api/admin/projects', {
    title: 'Private project',
    status: 'draft',
    content: [],
  });
  await admin.goto(`/admin/projects/${project.id}`);
  await admin.getByLabel('Summary').fill('PRIVATE NOTES');
  await api(admin.request, site.url, 'PUT', `/api/admin/projects/${project.id}`, {
    title: 'Private project',
    slug: project.slug,
    status: 'published',
    content: [],
    base_updated_at: project.updated_at,
  });
  await admin.getByRole('button', { name: 'Save draft' }).click();
  const conflict = admin.getByRole('alert').filter({ hasText: 'now published' });
  await expect(conflict).toBeVisible();
  await expect(admin.locator('.badge')).toHaveText('published');

  const stored = () => site.db.prepare('SELECT summary, status FROM projects WHERE id = ?').bind(project.id).first<Record<string, string>>();
  let asked = '';
  admin.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect.poll(() => asked).toMatch(/live/);
  await admin.waitForTimeout(500);
  expect((await stored())!.summary).not.toBe('PRIVATE NOTES');

  admin.once('dialog', (dialog) => void dialog.accept());
  await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect(conflict).toBeHidden();
  expect(await stored()).toMatchObject({ summary: 'PRIVATE NOTES', status: 'published' });
});

test('recovered edits whose slug followed the title overwrite a post published meanwhile, keeping its address', async ({ admin, site }) => {
  await admin.goto('/admin/posts/new');
  await admin.getByLabel('Title', { exact: true }).fill('Address kept');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  const id = new URL(admin.url()).pathname.split('/').pop()!;
  const saved = (await site.db.prepare('SELECT slug, updated_at FROM posts WHERE id = ?').bind(id).first<Record<string, string>>())!;
  await admin.getByLabel('Title', { exact: true }).fill('Address kept, retitled');
  await expect.poll(() => backups(admin, `post/${id}`)).toHaveLength(1);

  // Another tab saves and publishes before this one does.
  await api(admin.request, site.url, 'PUT', `/api/admin/posts/${id}`, {
    title: 'Address kept',
    slug: saved.slug,
    content: [paragraph('Published elsewhere.')],
    action: 'publish',
    base_updated_at: saved.updated_at,
  });
  admin.once('dialog', (dialog) => void dialog.accept());
  await admin.reload();
  await admin.getByRole('button', { name: 'Bring them back' }).click();
  const conflict = admin.getByRole('alert').filter({ hasText: 'older version' });
  await expect(conflict).toBeVisible();
  await expect(admin.getByLabel('Slug')).toHaveValue(saved.slug);

  admin.once('dialog', (dialog) => void dialog.accept());
  await conflict.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect(conflict).toBeHidden();
  await expect(admin.getByRole('alert')).toHaveCount(0);
  expect(await site.db.prepare('SELECT title, slug, status FROM posts WHERE id = ?').bind(id).first()).toEqual({
    title: 'Address kept, retitled',
    slug: saved.slug,
    status: 'published',
  });
});
