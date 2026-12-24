import { readFileSync } from 'node:fs';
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
  expect(results).toHaveLength(7);
  for (const { json, html } of results) expect((await renderDocument(JSON.parse(json))).html).toBe(html);
});

it('adds the editor’s notes to the starting essays, with matching word counts', async () => {
  const { results } = await storage.db
    .prepare('SELECT content_json, html, word_count FROM posts ORDER BY id')
    .all<{ content_json: string; html: string; word_count: number }>();
  expect(results).toHaveLength(2);
  for (const post of results) {
    expect(post.html).toMatch(/^<p><em>Editor’s note, December 2026:/);
    expect((await renderDocument(JSON.parse(post.content_json))).wordCount).toBe(post.word_count);
  }
});

it('leaves an already-edited starting essay untouched when migration 0004 runs', async () => {
  const other = await startStorage();
  try {
    const { results } = await other.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'`)
      .all<{ name: string }>();
    await other.db.batch([
      other.db.prepare('PRAGMA defer_foreign_keys = on'),
      ...results.map(({ name }) => other.db.prepare(`DROP TABLE ${name}`)),
    ]);
    await migrate(other.db, 3);
    await other.db
      .prepare(`UPDATE posts SET html = '<p>Edited by author</p>', updated_at = '2026-12-20T00:00:00.000Z' WHERE id = '00000000-0000-4000-8000-000000000015'`)
      .run();
    const sql = readFileSync('migrations/0004_seed_editor_notes.sql', 'utf8').replace(/^--.*$/gm, '');
    await other.db.batch(
      sql
        .split(/;\s*$/m)
        .filter((statement) => statement.trim())
        .map((statement) => other.db.prepare(statement)),
    );
    const edited = await other.db
      .prepare(`SELECT html FROM posts WHERE id = '00000000-0000-4000-8000-000000000015'`)
      .first<{ html: string }>();
    const unedited = await other.db
      .prepare(`SELECT html FROM posts WHERE id = '00000000-0000-4000-8000-000000000007'`)
      .first<{ html: string }>();
    expect(edited?.html).toBe('<p>Edited by author</p>');
    expect(unedited?.html).toMatch(/^<p><em>Editor’s note, December 2026:/);
  } finally {
    await other.stop();
  }
});
