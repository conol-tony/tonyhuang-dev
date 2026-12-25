/** Browser-side calls to the admin API. */
import { useSyncExternalStore } from 'react';

/** A failed request. `status` is 0 when the server could not be reached. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: Record<string, any> = {},
  ) {
    super(message);
  }

  get code(): string | undefined {
    return this.body.code;
  }

  /** Worth trying again later without changing anything. */
  get transient(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

async function unwrap<T>(response: Response): Promise<T> {
  const body: any = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(body?.error ?? `The server answered ${response.status}`, response.status, body ?? {});
  return body as T;
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new ApiError('Could not reach the server. Check your connection.', 0);
  }
}

export async function send<T>(method: 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  return unwrap(
    await request(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const MAX_EDGE = 2000;
const SMALL_ENOUGH = 300 * 1024;

interface Prepared {
  file: File;
  width?: number;
  height?: number;
}

/** Measures the image, and scales large photos down as WebP. GIFs are left alone to keep animation. */
export async function compressImage(file: File): Promise<Prepared> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return { file };
  const size = { width: bitmap.width, height: bitmap.height };
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || (scale === 1 && file.size <= SMALL_ENOUGH)) {
    bitmap.close();
    return { file, ...size };
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Safari cannot encode WebP and hands back a PNG, so the real type comes from the blob.
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
  return blob && blob.size < file.size
    ? { file: new File([blob], file.name, { type: blob.type }), width: canvas.width, height: canvas.height }
    : { file, ...size };
}

// ---- Uploads in progress, shared by every image field and the block editor on the page ----

let pending = 0;
let lastError = '';
const listeners = new Set<() => void>();
let snapshot = { pending, error: lastError };
const notify = () => {
  snapshot = { pending, error: lastError };
  listeners.forEach((listener) => listener());
};

/** How many uploads are still running, and the last one that failed. Saving waits for the first. */
export function useUploads() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

export function clearUploadError() {
  lastError = '';
  notify();
}

export async function uploadImage(file: File): Promise<string> {
  pending++;
  lastError = '';
  notify();
  try {
    const prepared = await compressImage(file);
    const form = new FormData();
    form.set('file', prepared.file);
    if (prepared.width && prepared.height) {
      form.set('width', String(prepared.width));
      form.set('height', String(prepared.height));
    }
    const { url } = await unwrap<{ url: string }>(await request('/api/admin/media', { method: 'POST', body: form }));
    return url;
  } catch (error) {
    lastError = `Image upload failed: ${(error as Error).message}`;
    throw error;
  } finally {
    pending--;
    notify();
  }
}
