import { afterAll, beforeAll, expect, it } from 'vitest';
import { renderDocument } from '../src/lib/render';
import { migrate, startStorage } from './helpers';

let storage: Awaited<ReturnType<typeof startStorage>>;
beforeAll(async () => {
  storage = await startStorage();
  // Migration 1 is already in; start again from an empty database with all of them.
  const { results } = await storage.db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'`)
    .all<{ name: string }>();
  await storage.db.batch([
    storage.db.prepare('PRAGMA defer_foreign_keys = on'),
    ...results.map(({ name }) => storage.db.prepare(`DROP TABLE ${name}`)),
  ]);
  await migrate(storage.db);
});
afterAll(() => storage.stop());

it('seeds HTML that matches the renderer', async () => {
  const { results } = await storage.db
    .prepare(
      `SELECT content_json AS json, html FROM posts UNION ALL SELECT content_json, html FROM post_revisions
       UNION ALL SELECT bio_json, bio_html FROM profile`,
    )
    .all<{ json: string; html: string }>();
  expect(results).toHaveLength(5);
  for (const { json, html } of results) expect(renderDocument(JSON.parse(json)).html).toBe(html);
});
