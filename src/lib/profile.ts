import { HttpError } from './errors';
import * as input from './input';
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
  const name = input.text(body, 'name', 120);
  if (!name) throw new HttpError(400, 'Add a name');
  const { blocks, json } = input.document(body, 'bio');
  const profile: Profile = {
    name,
    headline: input.text(body, 'headline', 300),
    bio_json: json,
    bio_html: renderDocument(blocks).html,
    avatar_url: input.url(body, 'avatar_url'),
    location: input.text(body, 'location', 120),
    links: input.links(body),
    updated_at: now,
  };
  await db
    .prepare(
      `INSERT OR REPLACE INTO profile (id, name, headline, bio_json, bio_html, avatar_url, location, links, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      profile.name,
      profile.headline,
      profile.bio_json,
      profile.bio_html,
      profile.avatar_url,
      profile.location,
      JSON.stringify(profile.links),
      profile.updated_at,
    )
    .run();
  return profile;
}
