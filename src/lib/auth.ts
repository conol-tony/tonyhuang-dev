/** Single-author login: one password, and a signed cookie that says when it expires. */

export const SESSION_COOKIE = 'th_session';
export const SESSION_SECONDS = 14 * 24 * 60 * 60;

export const MAX_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
/** Failed logins from everyone together; past this, only browsers that signed in before may try. */
export const MAX_GLOBAL_FAILURES = 50;
const GLOBAL = 'global-failures';

/** Marks a browser that has signed in before, so others sharing its address cannot lock it out. */
export const DEVICE_COOKIE = 'th_device';
export const DEVICE_SECONDS = 365 * 24 * 60 * 60;

export interface AuthSecrets {
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
}

export const isConfigured = (secrets: AuthSecrets) => Boolean(secrets.ADMIN_PASSWORD && secrets.SESSION_SECRET);

const encoder = new TextEncoder();

async function hmac(key: string, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message)));
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Compares keyed digests, so timing reveals neither the content nor the length of either string. */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const key = hex(crypto.getRandomValues(new Uint8Array(32)));
  const [left, right] = await Promise.all([hmac(key, a), hmac(key, b)]);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

export async function verifyPassword(secrets: AuthSecrets, password: string): Promise<boolean> {
  return isConfigured(secrets) && constantTimeEqual(password, secrets.ADMIN_PASSWORD!);
}

/** The password is part of the signed message, so changing it signs every device out. */
const sign = async (secrets: AuthSecrets, expires: string) =>
  hex(await hmac(secrets.SESSION_SECRET!, `session:${expires}:${secrets.ADMIN_PASSWORD}`));

export async function createSession(secrets: AuthSecrets, now = Date.now()): Promise<string> {
  const expires = String(now + SESSION_SECONDS * 1000);
  return `${expires}.${await sign(secrets, expires)}`;
}

export async function verifySession(secrets: AuthSecrets, token: string | undefined, now = Date.now()): Promise<boolean> {
  if (!isConfigured(secrets) || !token) return false;
  const [expires, signature, extra] = token.split('.');
  if (!/^\d+$/.test(expires) || !signature || extra !== undefined) return false;
  return (await constantTimeEqual(signature, await sign(secrets, expires))) && Number(expires) > now;
}

export async function createDeviceToken(secrets: AuthSecrets): Promise<string> {
  const id = crypto.randomUUID();
  return `${id}.${hex(await hmac(secrets.SESSION_SECRET!, `device:${id}`))}`;
}

/** The device id if the token is one we issued, otherwise null. */
export async function verifyDeviceToken(secrets: AuthSecrets, token: string | undefined): Promise<string | null> {
  if (!isConfigured(secrets) || !token) return null;
  const [id, signature, extra] = token.split('.');
  if (!id || !signature || extra !== undefined) return null;
  return (await constantTimeEqual(signature, hex(await hmac(secrets.SESSION_SECRET!, `device:${id}`)))) ? id : null;
}

/** A signed session that has not been signed out. */
export async function isSignedIn(secrets: AuthSecrets, db: D1Database, token: string | undefined, now = Date.now()) {
  if (!(await verifySession(secrets, token, now))) return false;
  const revoked = await db.prepare('SELECT 1 FROM revoked_sessions WHERE signature = ?').bind(token!.split('.')[1]).first();
  return revoked === null;
}

/** Ends a session on the server too, so a copied cookie stops working. */
export async function revokeSession(secrets: AuthSecrets, db: D1Database, token: string | undefined, now = Date.now()) {
  if (!(await verifySession(secrets, token, now))) return;
  const [expires, signature] = token!.split('.');
  await db.batch([
    db.prepare('DELETE FROM revoked_sessions WHERE expires_at <= ?').bind(now),
    db.prepare('INSERT OR IGNORE INTO revoked_sessions (signature, expires_at) VALUES (?, ?)').bind(signature, Number(expires)),
  ]);
}

/** IPv6 clients usually control a whole /64, so they are counted by that prefix. */
export function clientKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = ip.includes('::') ? Math.max(0, 8 - left.length - right.length) : 0;
  return [...left, ...Array(zeros).fill('0'), ...right]
    .slice(0, 4)
    .map((part) => part.replace(/^0+(?=.)/, ''))
    .join(':');
}

/**
 * Counts a login attempt and says whether it may proceed. Counting happens before
 * the password check and in one statement, so parallel guesses cannot slip past.
 */
export async function registerAttempt(db: D1Database, client: string, now = Date.now()): Promise<boolean> {
  const [, result] = await db.batch<{ attempts: number }>([
    db.prepare('DELETE FROM login_attempts WHERE window_started_at <= ?').bind(now - ATTEMPT_WINDOW_MS),
    db
      .prepare(
        `INSERT INTO login_attempts (client, attempts, window_started_at) VALUES (?, 1, ?)
         ON CONFLICT (client) DO UPDATE SET attempts = attempts + 1
         RETURNING attempts`,
      )
      .bind(client, now),
  ]);
  return result.results[0].attempts <= MAX_ATTEMPTS;
}

/** Counts a wrong password towards the limit for everyone. */
export async function registerFailure(db: D1Database, now = Date.now()): Promise<void> {
  await registerAttempt(db, GLOBAL, now);
}

/** True while failed logins from everyone together are over the limit. */
export async function globallyLimited(db: D1Database, now = Date.now()): Promise<boolean> {
  const row = await db
    .prepare('SELECT attempts FROM login_attempts WHERE client = ? AND window_started_at > ?')
    .bind(GLOBAL, now - ATTEMPT_WINDOW_MS)
    .first<{ attempts: number }>();
  return (row?.attempts ?? 0) >= MAX_GLOBAL_FAILURES;
}

export async function clearAttempts(db: D1Database, client: string): Promise<void> {
  await db.prepare('DELETE FROM login_attempts WHERE client = ?').bind(client).run();
}
