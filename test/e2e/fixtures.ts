import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import { PASSWORD, paragraph, startSite } from '../helpers';

type Site = Awaited<ReturnType<typeof startSite>>;

export interface SavedPost {
  id: string;
  slug: string;
  title: string;
  status: string;
  scheduled_for: string | null;
  updated_at: string;
}

export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

/** An ISO time as the value of a datetime-local input (the browser runs in UTC). */
export const localInput = (iso: string) => iso.slice(0, 16);

export async function signIn(page: Page) {
  await page.goto('/admin/login');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

/** Calls the admin API with the page's session, the way the editor does. */
export async function api<T>(request: APIRequestContext, origin: string, method: string, path: string, body?: unknown) {
  const response = await request.fetch(path, { method, data: body, headers: { origin } });
  const json = await response.json();
  if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${JSON.stringify(json)}`);
  return json as T;
}

export const test = base.extend<{ admin: Page; createPost: (body: Record<string, unknown>) => Promise<SavedPost> }, { site: Site }>({
  site: [
    async ({}, use) => {
      const site = await startSite({ port: 0 });
      await use(site);
      await site.stop();
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ site }, use) => use(site.url),
  admin: async ({ page }, use) => {
    await signIn(page);
    await use(page);
  },
  createPost: async ({ admin, site }, use) => {
    await use((body) =>
      api<SavedPost>(admin.request, site.url, 'POST', '/api/admin/posts', {
        slug: '',
        content: [paragraph('Body text.')],
        ...body,
      }),
    );
  },
});

export { expect, paragraph };
