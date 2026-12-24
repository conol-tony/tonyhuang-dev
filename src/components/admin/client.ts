/** Browser-side calls to the admin API. */

async function unwrap<T>(response: Response): Promise<T> {
  const body: any = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? `The server answered ${response.status}`);
  return body as T;
}

export async function send<T>(method: 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  return unwrap(
    await fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const MAX_EDGE = 2000;
const SMALL_ENOUGH = 300 * 1024;

/** Scales large photos down and re-encodes them as WebP. GIFs are left alone to keep animation. */
export async function compressImage(file: File): Promise<File> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= SMALL_ENOUGH) return file;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Safari cannot encode WebP and hands back a PNG, so the real type comes from the blob.
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
  return blob && blob.size < file.size ? new File([blob], file.name, { type: blob.type }) : file;
}

export async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.set('file', await compressImage(file));
  const { url } = await unwrap<{ url: string }>(await fetch('/api/admin/media', { method: 'POST', body: form }));
  return url;
}
