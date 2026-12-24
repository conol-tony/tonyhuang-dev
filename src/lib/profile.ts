import { HttpError, checkBase, conflict, nextStamp } from './errors';
import * as input from './input';
import { documentImageSizes } from './media';
import { nowIso } from './posts';
import { renderDocument } from './render';

interface ProfileRow {
  name: string;
  headline: string;
  bio_json: string;
  bio_html: string;
  avatar_url: string | null;
  location: string;
  links: string;
  updated_at: string;
}

export type Profile = Omit<ProfileRow, 'links'> & { links: input.ProfileLink[] };

/** Before the first save there is no row; its `updated_at` of '' is the edit token for creating it. */
const EMPTY: Profile = {
  name: 'Tony Huang',
  headline: '',
  bio_json: '[]',
  bio_html: '',
  avatar_url: null,
  location: '',
  links: [],
  updated_at: '',
};

export async function getProfile(db: D1Database): Promise<Profile> {
  const row = await db
    .prepare('SELECT name, headline, bio_json, bio_html, avatar_url, location, links, updated_at FROM profile WHERE id = 1')
    .first<ProfileRow>();
  return row ? { ...row, links: JSON.parse(row.links) } : EMPTY;
}

export async function saveProfile(db: D1Database, body: input.Body, now = nowIso()): Promise<Profile> {
  const existing = await getProfile(db);
  checkBase(body, existing);
  const name = input.text(body, 'name', 120);
  if (!name) throw new HttpError(400, 'Add a name', { field: 'name' });
  const { blocks, json } = input.document(body, 'bio');
  const profile: Profile = {
    name,
    headline: input.text(body, 'headline', 300),
    bio_json: json,
    bio_html: (await renderDocument(blocks, await documentImageSizes(db, blocks))).html,
    avatar_url: input.url(body, 'avatar_url', 'The photo URL'),
    location: input.text(body, 'location', 120),
    links: input.links(body),
    updated_at: nextStamp(now, existing.updated_at || undefined),
  };
  const values = [
    profile.name,
    profile.headline,
    profile.bio_json,
    profile.bio_html,
    profile.avatar_url,
    profile.location,
    JSON.stringify(profile.links),
    profile.updated_at,
  ];
  // Both statements only write when the row is still the one this editor loaded.
  const { meta } = await (
    existing.updated_at
      ? db
          .prepare(
            `UPDATE profile SET name = ?, headline = ?, bio_json = ?, bio_html = ?, avatar_url = ?, location = ?,
             links = ?, updated_at = ? WHERE id = 1 AND updated_at = ?`,
          )
          .bind(...values, existing.updated_at)
      : db
          .prepare(
            `INSERT INTO profile (id, name, headline, bio_json, bio_html, avatar_url, location, links, updated_at)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
          )
          .bind(...values)
  ).run();
  if (meta.changes === 0) throw conflict(await getProfile(db));
  return profile;
}
