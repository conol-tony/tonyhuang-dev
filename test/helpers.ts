import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const COMPATIBILITY = {
  compatibilityDate: '2026-12-16',
  compatibilityFlags: ['global_fetch_strictly_public', 'nodejs_compat'],
};
const STORAGE = { d1Databases: ['DB'], r2Buckets: ['MEDIA'] };

/** Applies migrations/*.sql in order. Statements end with ";" at the end of a line. */
export async function migrate(db: D1Database, upTo = Infinity) {
  const files = readdirSync('migrations').sort().slice(0, upTo);
  for (const file of files) {
    const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/^--.*$/gm, '');
    await db.batch(
      sql
        .split(/;\s*$/m)
        .filter((statement) => statement.trim())
        .map((statement) => db.prepare(statement)),
    );
  }
}

/** A real in-memory D1 database (all migrations, including the seed content) and R2 bucket. */
export async function startStorage() {
  const mf = new Miniflare(convertV4MiniflareOptions({ ...COMPATIBILITY, ...STORAGE, modules: true, script: 'export default {}' }));
  const db = (await mf.getD1Database('DB')) as unknown as D1Database;
  const bucket = (await mf.getR2Bucket('MEDIA')) as unknown as R2Bucket;
  await migrate(db);
  return { db, bucket, stop: () => mf.dispose() };
}

export const ORIGIN = 'https://tonyhuang.dev';
export const PASSWORD = 'correct horse battery staple';

/**
 * Runs the built Worker (`astro build` output) with in-memory storage and the seed content.
 * With `port` (0 picks a free one) it also listens on 127.0.0.1, for a browser; `url` is then its address.
 */
export async function startSite({ port }: { port?: number } = {}) {
  const root = '.cloudflare/output/v1/workers/default';
  // The entry module has to come first.
  const files = readdirSync(`${root}/bundle`, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.mjs'));
  const modules = ['entry.mjs', ...files.filter((file) => file !== 'entry.mjs')].map((file) => ({
    type: 'ESModule' as const,
    path: `${root}/bundle/${file}`,
  }));
  const mf = new Miniflare(convertV4MiniflareOptions({
    ...COMPATIBILITY,
    ...STORAGE,
    modulesRoot: `${root}/bundle`,
    modules,
    assets: { directory: `${root}/assets`, binding: 'ASSETS', routerConfig: { has_user_worker: true } },
    bindings: { ADMIN_PASSWORD: PASSWORD, SESSION_SECRET: 'test-session-secret' },
    ...(port === undefined ? {} : { host: '127.0.0.1', port }),
  }));
  const url = (await mf.ready).origin;
  const db = (await mf.getD1Database('DB')) as unknown as D1Database;
  await migrate(db);
  const request = (path: string, init: Record<string, any> = {}) =>
    mf.dispatchFetch(ORIGIN + path, { redirect: 'manual', ...init });
  return { mf, db, url, request, stop: () => mf.dispose() };
}

export const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text, styles: {} }] });
