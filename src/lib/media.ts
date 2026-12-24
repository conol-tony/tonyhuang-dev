import { HttpError } from './errors';
import { nowIso } from './posts';
import { imageUrls, type ImageSize, type ImageSizes } from './render';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_EDGE = 20_000;

// No SVG: it can carry scripts and these files are served from our own origin.
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

/** The browser measures the image before uploading; a size that does not parse is left out. */
function dimension(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= MAX_EDGE ? number : null;
}

export interface Upload {
  url: string;
  width: number | null;
  height: number | null;
}

export async function uploadImage(
  db: D1Database,
  bucket: R2Bucket,
  file: unknown,
  size: { width?: unknown; height?: unknown } = {},
  now = nowIso(),
): Promise<Upload> {
  if (!(file instanceof File)) throw new HttpError(400, 'No file was uploaded');
  const extension = EXTENSIONS[file.type];
  if (!extension) throw new HttpError(415, 'Images must be JPEG, PNG, WebP, GIF or AVIF');
  if (file.size > MAX_BYTES) throw new HttpError(413, 'Images can be at most 10 MB');
  const width = dimension(size.width);
  const height = width ? dimension(size.height) : null;

  const key = `${now.slice(0, 7).replace('-', '/')}/${crypto.randomUUID()}.${extension}`;
  await bucket.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  await db
    .prepare('INSERT INTO media (key, content_type, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(key, file.type, file.size, height ? width : null, height, now)
    .run();
  return { url: `/media/${key}`, width: height ? width : null, height };
}

/** Sizes of the given URLs that point at our own uploads. */
export async function mediaSizes(db: D1Database, urls: (string | null | undefined)[]): Promise<ImageSizes> {
  const keys = [...new Set(urls.filter((url): url is string => !!url?.startsWith('/media/')).map((url) => url.slice(7)))];
  if (keys.length === 0) return {};
  const { results } = await db
    .prepare(
      `SELECT key, width, height FROM media
       WHERE key IN (SELECT value FROM json_each(?)) AND width IS NOT NULL AND height IS NOT NULL`,
    )
    .bind(JSON.stringify(keys))
    .all<{ key: string } & ImageSize>();
  return Object.fromEntries(results.map(({ key, width, height }) => [`/media/${key}`, { width, height }]));
}

export const documentImageSizes = (db: D1Database, blocks: unknown) => mediaSizes(db, imageUrls(blocks));

export async function serveMedia(bucket: R2Bucket, key: string, request: Request): Promise<Response | null> {
  const object = await bucket.get(key, { onlyIf: request.headers });
  if (!object) return null;
  const headers = new Headers({
    // Keys are random and never reused, so the bytes behind a URL never change.
    'cache-control': 'public, max-age=31536000, immutable',
    'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
    etag: object.httpEtag,
  });
  return 'body' in object ? new Response(object.body, { headers }) : new Response(null, { status: 304, headers });
}
