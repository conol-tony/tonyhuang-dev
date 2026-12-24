/** Validation for JSON sent by the admin UI. */
import { HttpError } from './errors';
import { safeUrl, safeWebUrl } from './render';

// D1 rows max out at 2 MB, and a row holds both the JSON and the rendered HTML.
const MAX_DOCUMENT_BYTES = 800_000;

export type Body = Record<string, unknown>;

export function text(body: Body, key: string, max = 500): string {
  const value = body[key] ?? '';
  if (typeof value !== 'string') throw new HttpError(400, `${key} must be text`);
  if (value.length > max) throw new HttpError(400, `${key} is longer than ${max} characters`);
  return value.trim();
}

export function url(body: Body, key: string): string | null {
  const value = text(body, key, 2000);
  if (!value) return null;
  const safe = safeWebUrl(value);
  if (!safe) throw new HttpError(400, `${key} must be an http(s) URL or a path on this site`);
  return safe;
}

export function tags(body: Body): string[] {
  const value = body.tags ?? [];
  if (!Array.isArray(value)) throw new HttpError(400, 'tags must be a list');
  const clean = value.map((tag) => String(tag).trim().slice(0, 40)).filter(Boolean);
  return [...new Set(clean)].slice(0, 20);
}

export interface ProfileLink {
  label: string;
  href: string;
}

export function links(body: Body): ProfileLink[] {
  const value = body.links ?? [];
  if (!Array.isArray(value)) throw new HttpError(400, 'links must be a list');
  return value.slice(0, 20).map((link) => {
    const label = String(link?.label ?? '').trim().slice(0, 60);
    const href = safeUrl(link?.href);
    if (!label || !href) throw new HttpError(400, 'Every link needs a label and a valid URL');
    return { label, href };
  });
}

export function document(body: Body, key = 'content'): { blocks: unknown[]; json: string } {
  const blocks = body[key] ?? [];
  if (!Array.isArray(blocks)) throw new HttpError(400, `${key} must be a BlockNote document`);
  const json = JSON.stringify(blocks);
  if (new TextEncoder().encode(json).length > MAX_DOCUMENT_BYTES) {
    throw new HttpError(413, 'This document is too large to save (limit 800 KB, excluding images)');
  }
  return { blocks, json };
}

/** A UTC ISO timestamp strictly after `now`. */
export function futureDate(value: unknown, now: string): string {
  const date = new Date(typeof value === 'string' ? value : NaN);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'Pick a date and time to schedule for');
  const iso = date.toISOString();
  if (iso <= now) throw new HttpError(400, 'The scheduled time must be in the future');
  return iso;
}
