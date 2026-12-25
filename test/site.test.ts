/** End-to-end checks against the built Worker. Needs `astro build` first (`npm test` does both). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN, PASSWORD, paragraph, startSite } from './helpers';

let site: Awaited<ReturnType<typeof startSite>>;
let cookie: string;

const login = (password: string, ip = '10.0.0.1', next = '') =>
  site.request(`/admin/login${next}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'cf-connecting-ip': ip, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password }).toString(),
  });

async function call(method: string, path: string, body?: unknown) {
  const response = await site.request(path, {
    method,
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
}

const html = async (path: string, headers = {}) => (await site.request(path, { headers })).text();
const publicPages = async () => (await Promise.all(['/', '/blog', '/rss.xml', '/sitemap.xml'].map((path) => html(path)))).join('\n');

beforeAll(async () => {
  site = await startSite();
  cookie = (await login(PASSWORD)).headers.get('set-cookie')!.split(';')[0];
}, 30_000);
afterAll(() => site?.stop());

describe('public pages', () => {
  it.each([
    ['/', 'Tony Huang'],
    ['/blog', 'Hello, again'],
    ['/blog/2026-12-19-hello-again', 'Write to think.'],
    ['/projects', 'OpenWalkieTalkie'],
    ['/rss.xml', 'https://tonyhuang.dev/blog/2026-12-19-hello-again'],
    ['/sitemap.xml', '<loc>https://tonyhuang.dev/blog/2026-12-14-a-site-that-lasts</loc>'],
  ])('%s responds without a login', async (path, text) => {
    // Browsers send this header, which changes how Workers assets route a request.
    const response = await site.request(path, { headers: { 'sec-fetch-mode': 'navigate' } });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(text);
  });

  it.each(['/nope', '/blog/nope', '/projects/nope'])('%s is a styled 404', async (path) => {
    const response = await site.request(path);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Page not found');
  });

  it('sends a project with nothing written about it to its own site', async () => {
    const response = await site.request('/projects/cohdl');
    expect([response.status, response.headers.get('location')]).toEqual([302, 'https://cohdl.ai']);
    expect(await html('/sitemap.xml')).not.toContain('/projects/cohdl');
    expect(await html('/projects')).toContain('href="https://cohdl.ai"');
  });

  it('serves each page at one address, without a trailing slash', async () => {
    for (const path of ['/blog/', '/projects/']) {
      const response = await site.request(path);
      expect([response.status, response.headers.get('location')]).toEqual([301, path.slice(0, -1)]);
    }
  });

  it('sends caching and security headers', async () => {
    const page = await site.request('/blog');
    expect(page.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await site.request('/rss.xml')).headers.get('cache-control')).toBe('public, max-age=300');
    expect((await site.request('/nope')).headers.get('cache-control')).toBe('no-store');
  });

  it('describes pages for link previews and search engines', async () => {
    const home = await html('/');
    expect(home).toContain('<meta property="og:image" content="https://tonyhuang.dev/og.png">');
    expect(home).toContain('<meta property="og:site_name" content="Tony Huang">');
    expect(home).toContain('"@type":"Person"');
    expect(home).toMatch(/<link rel="preload" href="[^"]+\.woff2" as="font" type="font\/woff2" crossorigin>/);
    expect(home).toContain('<a class="skip-link" href="#content">');
    expect(home).not.toMatch(/<h2>[^<]*<a href="\/blog">/);
    const post = await html('/blog/2026-12-19-hello-again');
    expect(post).toContain('<meta property="article:published_time" content="2026-12-19T00:00:00.000Z">');
    expect(post).toContain('"@type":"BlogPosting"');
    expect(post).toContain('<a href="/blog" class="in-section">Blog</a>');
    expect(post).not.toContain('aria-current="page">Blog');
    expect(await html('/blog')).toContain('<a href="/blog" aria-current="page">Blog</a>');
  });

  it('marks Chinese posts as Chinese', async () => {
    const { body } = await call('POST', '/api/admin/posts', { title: '你好世界', content: [paragraph('这是一篇中文文章，用来测试语言。')], action: 'publish' });
    expect(await html(`/blog/${encodeURIComponent(body.slug)}`)).toContain('<html lang="zh">');
  });

  it('redirects old URLs', async () => {
    const response = await site.request('/writing/2026-12-19-hello-again/');
    expect([response.status, response.headers.get('location')]).toEqual([301, '/blog/2026-12-19-hello-again']);
  });
});

describe('access control', () => {
  it.each(['/admin', '/admin/posts/new', '/admin/projects', '/admin/profile', '/%61dmin', '/admin/'])(
    '%s sends visitors to the login page',
    async (path) => {
      const response = await site.request(path);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toMatch(/^\/admin\/login\?next=/);
    },
  );

  it.each([
    ['POST', '/api/admin/posts'],
    ['PUT', '/api/admin/profile'],
    ['POST', '/api/admin/media'],
    ['DELETE', '/api/admin/posts/00000000-0000-4000-8000-000000000015'],
  ])('%s %s needs a session', async (method, path) => {
    const response = await site.request(path, { method, headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: '{}' });
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('refuses writes from another origin, even with a session', async () => {
    const response = await site.request('/api/admin/posts', {
      method: 'POST',
      headers: { cookie, origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    });
    expect(response.status).toBe(403);
  });

  it('sets a locked-down cookie and only redirects within the admin', async () => {
    const response = await login(PASSWORD, '10.0.0.2', '?next=/admin/projects');
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/admin/projects');
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect((await login(PASSWORD, '10.0.0.2', '?next=https://evil.example')).headers.get('location')).toBe('/admin');
  });

  it('limits failed logins per address', async () => {
    for (let i = 0; i < 5; i++) expect((await login('wrong', '10.0.0.3')).status).toBe(401);
    expect((await login(PASSWORD, '10.0.0.3')).status).toBe(429);
    expect((await login(PASSWORD, '10.0.0.4')).status).toBe(303);
  });

  it('still lets in a browser that signed in before when its address is locked out', async () => {
    const first = await login(PASSWORD, '10.0.0.5');
    const device = first.headers.getSetCookie().find((value) => value.startsWith('th_device='))!.split(';')[0];
    for (let i = 0; i < 6; i++) await login('wrong', '10.0.0.5');
    expect((await login(PASSWORD, '10.0.0.5')).status).toBe(429);
    const known = await site.request('/admin/login', {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: device, 'cf-connecting-ip': '10.0.0.5', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ password: PASSWORD }).toString(),
    });
    expect(known.status).toBe(303);
  });

  it('offers password managers a username', async () => {
    expect(await html('/admin/login')).toContain('autocomplete="username"');
  });

  it('signs out, and the old cookie stops working', async () => {
    const own = (await login(PASSWORD, '10.0.0.6')).headers.get('set-cookie')!.split(';')[0];
    expect((await site.request('/admin', { headers: { cookie: own } })).status).toBe(200);
    const response = await site.request('/admin/logout', { method: 'POST', headers: { cookie: own, origin: ORIGIN } });
    expect(response.headers.get('location')).toBe('/admin/login');
    expect(response.headers.get('set-cookie')).toMatch(/th_session=(deleted)?;.*Expires=Thu, 01 Jan 1970/i);
    expect((await site.request('/admin', { headers: { cookie: own } })).status).toBe(302);
    const api = await site.request('/api/admin/posts', { method: 'POST', headers: { cookie: own, origin: ORIGIN }, body: '{}' });
    expect([api.status, ((await api.json()) as any).code]).toEqual([401, 'signed_out']);
  });
});

describe('publishing', () => {
  it('goes from draft to published to restored', async () => {
    const created = await call('POST', '/api/admin/posts', { title: '你好 World', content: [paragraph('First draft')] });
    expect(created.status).toBe(200);
    const { id, slug } = created.body;
    const url = `/blog/${encodeURIComponent(slug)}`;

    expect((await site.request(url)).status).toBe(404);
    expect(await publicPages()).not.toContain('你好 World');
    expect(await html(`/admin/posts/${id}/preview`, { cookie })).toContain('First draft');

    const published = await call('PUT', `/api/admin/posts/${id}`, {
      title: '你好 World',
      slug,
      content: [paragraph('Second')],
      action: 'publish',
      base_updated_at: created.body.updated_at,
    });
    expect(published.status).toBe(200);
    expect(await html(url)).toContain('<p>Second</p>');
    expect(await publicPages()).toContain('你好 World');

    const history = await html(`/admin/posts/${id}/history`, { cookie });
    const versions = [...history.matchAll(/[?;]v=([\w-]+)/g)].map((match) => match[1]);
    expect(versions).toHaveLength(2);
    expect(await html(`/admin/posts/${id}/history?v=${versions[1]}`, { cookie })).toContain('First draft');

    const unconfirmed = await call('POST', `/api/admin/posts/${id}/restore`, { revision_id: versions[1] });
    expect([unconfirmed.status, unconfirmed.body.code]).toEqual([409, 'confirm_live']);
    expect(await html(url)).toContain('<p>Second</p>');
    expect((await call('POST', `/api/admin/posts/${id}/restore`, { revision_id: versions[1], confirm_live: true })).status).toBe(200);
    expect(await html(url)).toContain('<p>First draft</p>');
  });

  it('shows a scheduled post only once it is due, and the cron publishes it', async () => {
    const soon = new Date(Date.now() + 60_000).toISOString();
    const { body: post } = await call('POST', '/api/admin/posts', {
      title: 'From the future',
      content: [paragraph('Soon')],
      action: 'schedule',
      scheduled_for: soon,
    });
    expect((await site.request('/blog/from-the-future')).status).toBe(404);
    expect(await publicPages()).not.toContain('From the future');

    // Move the schedule rather than the clock.
    const past = new Date(Date.now() - 1000).toISOString();
    await site.db.prepare('UPDATE posts SET scheduled_for = ? WHERE id = ?').bind(past, post.id).run();
    expect((await site.request('/blog/from-the-future')).status).toBe(200);
    expect(await publicPages()).toContain('From the future');

    const worker = await site.mf.getWorker();
    await worker.scheduled({ cron: '*/5 * * * *' });
    const row = await site.db.prepare('SELECT status, published_at FROM posts WHERE id = ?').bind(post.id).first();
    expect(row).toEqual({ status: 'published', published_at: past });
  });

  it('lists a due scheduled post as published in the admin, and asks before restoring it', async () => {
    const { body: post } = await call('POST', '/api/admin/posts', {
      title: 'Crossing over',
      content: [paragraph('One')],
      action: 'schedule',
      scheduled_for: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(await html('/admin?status=scheduled', { cookie })).toContain('Crossing over');
    const past = new Date(Date.now() - 1000).toISOString();
    await site.db.prepare('UPDATE posts SET scheduled_for = ? WHERE id = ?').bind(past, post.id).run();
    expect(await html('/admin?status=scheduled', { cookie })).not.toContain('Crossing over');
    expect(await html('/admin?status=published', { cookie })).toContain('Crossing over');
    const { body: edited } = await call('PUT', `/api/admin/posts/${post.id}`, {
      title: 'Crossing over',
      slug: post.slug,
      content: [paragraph('Two')],
      base_updated_at: post.updated_at,
    });
    expect(edited.status).toBe('published');
    const [older] = (await site.db.prepare('SELECT id FROM post_revisions WHERE post_id = ? ORDER BY created_at').bind(post.id).all<{ id: string }>()).results;
    expect(await html(`/admin/posts/${post.id}/history?v=${older.id}`, { cookie })).toMatch(/data-live/);
  });

  it('answers a stale save with a conflict that carries the saved version', async () => {
    const { body: post } = await call('POST', '/api/admin/posts', { title: 'Shared', content: [paragraph('a')] });
    const base = post.updated_at;
    expect((await call('PUT', `/api/admin/posts/${post.id}`, { title: 'Tab one', content: [], base_updated_at: base })).status).toBe(200);
    const stale = await call('PUT', `/api/admin/posts/${post.id}`, { title: 'Tab two', content: [], base_updated_at: base });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'conflict', current: { title: 'Tab one' } });
  });

  it('previews what is in the editor, not what was saved', async () => {
    const response = await site.request('/admin/preview', {
      method: 'POST',
      headers: { cookie, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: JSON.stringify({ kind: 'post', title: 'Unsaved title', content: [paragraph('Unsaved words')] }) }).toString(),
    });
    expect(response.status).toBe(200);
    const page = await response.text();
    expect(page).toContain('Unsaved words');
    expect(page).toContain('<meta name="robots" content="noindex">');
  });

  it('dates the preview of a saved post as the post is dated', async () => {
    const live = (await site.db.prepare("SELECT id FROM posts WHERE slug = '2026-12-19-hello-again'").first<{ id: string }>())!;
    const response = await site.request('/admin/preview', {
      method: 'POST',
      headers: { cookie, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: JSON.stringify({ kind: 'post', id: live.id, title: 'Hello, again', content: [paragraph('Edited')] }) }).toString(),
    });
    expect(await response.text()).toContain('Dec 19, 2026');
  });

  it('redirects the old address of a renamed post', async () => {
    const { body: post } = await call('POST', '/api/admin/posts', { title: 'Before', content: [paragraph('x')], action: 'publish' });
    await call('PUT', `/api/admin/posts/${post.id}`, { title: 'Before', slug: 'after', content: [paragraph('x')], base_updated_at: post.updated_at });
    const response = await site.request('/blog/before');
    expect([response.status, response.headers.get('location')]).toEqual([301, '/blog/after']);
  });

  it('reports validation errors as JSON', async () => {
    expect(await call('POST', '/api/admin/posts', { title: '', action: 'publish' })).toEqual({
      status: 400,
      body: { error: 'Add a title before publishing', field: 'title' },
    });
    expect((await call('PUT', '/api/admin/posts/missing', {})).status).toBe(404);
  });
});

describe('media', () => {
  const upload = async (type: string) => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array([1, 2, 3])], 'x', { type }));
    const request = new Request(`${ORIGIN}/api/admin/media`, { method: 'POST', body: form });
    return site.request('/api/admin/media', {
      method: 'POST',
      headers: { cookie, origin: ORIGIN, 'content-type': request.headers.get('content-type')! },
      body: await request.arrayBuffer(),
    });
  };

  it('stores an image in R2 and serves it publicly', async () => {
    const { url } = (await (await upload('image/png')).json()) as { url: string };
    expect(url).toMatch(/^\/media\/\d{4}\/\d\d\/[\w-]+\.png$/);
    const response = await site.request(url);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect((await site.request(url, { headers: { 'if-none-match': response.headers.get('etag')! } })).status).toBe(304);
  });

  it('refuses SVG, which can carry scripts', async () => {
    expect((await upload('image/svg+xml')).status).toBe(415);
  });
});
