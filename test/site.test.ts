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
    ['/projects/cohdl', 'A language and toolchain for hardware.'],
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

  it('signs out', async () => {
    const response = await site.request('/admin/logout', { method: 'POST', headers: { cookie, origin: ORIGIN } });
    expect(response.headers.get('location')).toBe('/admin/login');
    expect(response.headers.get('set-cookie')).toMatch(/th_session=(deleted)?;.*Expires=Thu, 01 Jan 1970/i);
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

    await call('PUT', `/api/admin/posts/${id}`, { title: '你好 World', slug, content: [paragraph('Second')], action: 'publish' });
    expect(await html(url)).toContain('<p>Second</p>');
    expect(await publicPages()).toContain('你好 World');

    const history = await html(`/admin/posts/${id}/history`, { cookie });
    const versions = [...history.matchAll(/history\?v=([\w-]+)/g)].map((match) => match[1]);
    expect(versions).toHaveLength(2);
    expect(await html(`/admin/posts/${id}/history?v=${versions[1]}`, { cookie })).toContain('First draft');

    expect((await call('POST', `/api/admin/posts/${id}/restore`, { revision_id: versions[1] })).status).toBe(200);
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

  it('reports validation errors as JSON', async () => {
    expect(await call('POST', '/api/admin/posts', { title: '', action: 'publish' })).toEqual({
      status: 400,
      body: { error: 'Add a title before publishing' },
    });
    expect((await call('PUT', '/api/admin/posts/missing', {})).status).toBe(404);
  });
});

describe('media', () => {
  const upload = (type: string) => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array([1, 2, 3])], 'x', { type }));
    const request = new Request(`${ORIGIN}/api/admin/media`, { method: 'POST', body: form });
    return request.arrayBuffer().then((body) =>
      site.request('/api/admin/media', {
        method: 'POST',
        headers: { cookie, origin: ORIGIN, 'content-type': request.headers.get('content-type')! },
        body,
      }),
    );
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
