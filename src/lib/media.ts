import { HttpError } from './errors';
import { nowIso } from './posts';

const MAX_BYTES = 10 * 1024 * 1024;

// No SVG: it can carry scripts and these files are served from our own origin.
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

export async function uploadImage(db: D1Database, bucket: R2Bucket, file: unknown, now = nowIso()): Promise<string> {
  if (!(file instanceof File)) throw new HttpError(400, 'No file was uploaded');
  const extension = EXTENSIONS[file.type];
  if (!extension) throw new HttpError(415, 'Images must be JPEG, PNG, WebP, GIF or AVIF');
  if (file.size > MAX_BYTES) throw new HttpError(413, 'Images can be at most 10 MB');

  const key = `${now.slice(0, 7).replace('-', '/')}/${crypto.randomUUID()}.${extension}`;
  await bucket.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  await db
    .prepare('INSERT INTO media (key, content_type, size, created_at) VALUES (?, ?, ?, ?)')
    .bind(key, file.type, file.size, now)
    .run();
  return `/media/${key}`;
}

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
