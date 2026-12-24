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

  // No autosave while the choice is open, and pressing Save draft still gets a conflict instead of overwriting.
  await reopened.waitForTimeout(12_000);
  const title = async () => (await site.db.prepare('SELECT title FROM posts WHERE id = ?').bind(post.id).first<{ title: string }>())!.title;
  expect(await title()).toBe('Newer title');
  await reopened.getByRole('button', { name: 'Save draft' }).click();
  await expect(reopened.getByRole('alert')).toContainText(/changed/i);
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
