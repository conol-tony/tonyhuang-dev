/** Validation for JSON sent by the admin UI. */
import { HttpError } from './errors';

// D1 rows max out at 2 MB, and a row holds both the JSON and the rendered HTML.
const MAX_DOCUMENT_BYTES = 800_000;

export type Body = Record<string, unknown>;

export function text(body: Body, key: string, max = 500): string {
  const value = body[key] ?? '';
  if (typeof value !== 'string') throw new HttpError(400, `${key} must be text`);
  if (value.length > max) throw new HttpError(400, `${key} is longer than ${max} characters`);
  return value.trim();
}

/**
 * An absolute http(s) URL with a real host, or a path on this site starting with one "/".
 * A bare "example.com" is refused: browsers would treat it as a path and link to /example.com.
 */
export function linkTarget(value: string, schemes = ['http:', 'https:']): string | null {
  const trimmed = value.trim();
  if (/^\/(?!\/)\S*$/.test(trimmed)) return trimmed;
  if (/\s/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (!schemes.includes(url.protocol)) return null;
    if (url.protocol.startsWith('http') && !/^[^.]+\..+|^localhost$/.test(url.hostname)) return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function url(body: Body, key: string, label = key): string | null {
  const value = text(body, key, 2000);
  if (!value) return null;
  const safe = linkTarget(value);
  if (!safe) throw new HttpError(400, `${label} must start with https:// (or with / for a page on this site)`, { field: key });
  return safe;
}

/** Alt text: null when not written yet, '' for a decorative image. */
export function alt(body: Body, key: string): string | null {
  const value = body[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${key} must be text`);
  return value === '' ? '' : value.trim().slice(0, 500) || null;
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
    const href = linkTarget(String(link?.href ?? ''), ['http:', 'https:', 'mailto:', 'tel:']);
    if (!label || !href) {
      throw new HttpError(400, 'Every link needs a label and a URL starting with https://, mailto: or /', { field: 'links' });
    }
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
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'Pick a date and time to schedule for', { field: 'scheduled_for' });
  const iso = date.toISOString();
  if (iso <= now) throw new HttpError(400, 'The scheduled time must be in the future', { field: 'scheduled_for' });
  return iso;
}
