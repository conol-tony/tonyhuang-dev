import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ATTEMPT_WINDOW_MS,
  MAX_ATTEMPTS,
  MAX_GLOBAL_FAILURES,
  createDeviceToken,
  globallyLimited,
  isSignedIn,
  registerFailure,
  revokeSession,
  verifyDeviceToken,
  SESSION_SECONDS,
  clearAttempts,
  clientKey,
  constantTimeEqual,
  createSession,
  registerAttempt,
  verifyPassword,
  verifySession,
} from '../src/lib/auth';
import { startStorage } from './helpers';

const secrets = { ADMIN_PASSWORD: 'pw', SESSION_SECRET: 'secret' };
const NOW = 1_800_000_000_000;

describe('session', () => {
  it('accepts its own token until it expires', async () => {
    const token = await createSession(secrets, NOW);
    expect(await verifySession(secrets, token, NOW)).toBe(true);
    expect(await verifySession(secrets, token, NOW + SESSION_SECONDS * 1000 - 1)).toBe(true);
    expect(await verifySession(secrets, token, NOW + SESSION_SECONDS * 1000)).toBe(false);
  });

  it('rejects tampered and malformed tokens', async () => {
    const [expires, signature] = (await createSession(secrets, NOW)).split('.');
    const bad = [undefined, '', '.', expires, `${Number(expires) + 1}.${signature}`, `${expires}.${signature}.x`, `${expires}.`, `x.${signature}`];
    for (const token of bad) expect(await verifySession(secrets, token, NOW), String(token)).toBe(false);
  });

  it('stops working when the secret or the password changes', async () => {
    const token = await createSession(secrets, NOW);
    expect(await verifySession({ ...secrets, SESSION_SECRET: 'other' }, token, NOW)).toBe(false);
    expect(await verifySession({ ...secrets, ADMIN_PASSWORD: 'other' }, token, NOW)).toBe(false);
  });
});

describe('device token', () => {
  it('recognises its own tokens only', async () => {
    const token = await createDeviceToken(secrets);
    expect(await verifyDeviceToken(secrets, token)).toBe(token.split('.')[0]);
    expect(await verifyDeviceToken({ ...secrets, SESSION_SECRET: 'other' }, token)).toBeNull();
    for (const bad of [undefined, '', 'x', `x.${token.split('.')[1]}`, `${token}.x`]) expect(await verifyDeviceToken(secrets, bad)).toBeNull();
  });
});

describe('password', () => {
  it('matches only the exact password', async () => {
    expect(await verifyPassword(secrets, 'pw')).toBe(true);
    for (const wrong of ['', 'p', 'pw ', 'PW']) expect(await verifyPassword(secrets, wrong)).toBe(false);
    expect(await constantTimeEqual('a', 'a')).toBe(true);
  });

  it('refuses everything when the secrets are missing', async () => {
    expect(await verifyPassword({}, '')).toBe(false);
    expect(await verifyPassword({ ADMIN_PASSWORD: 'pw' }, 'pw')).toBe(false);
  });
});

describe('rate limit', () => {
  let storage: Awaited<ReturnType<typeof startStorage>>;
  beforeAll(async () => void (storage = await startStorage()));
  afterAll(() => storage.stop());

  it('blocks a client after too many attempts, until the window ends', async () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await registerAttempt(storage.db, '1.1.1.1', NOW + i)).toBe(true);
    expect(await registerAttempt(storage.db, '1.1.1.1', NOW + 10)).toBe(false);
    expect(await registerAttempt(storage.db, '2.2.2.2', NOW + 10)).toBe(true);
    expect(await registerAttempt(storage.db, '1.1.1.1', NOW + ATTEMPT_WINDOW_MS)).toBe(true);
  });

  it('counts parallel attempts', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => registerAttempt(storage.db, '3.3.3.3', NOW)));
    expect(results.filter(Boolean)).toHaveLength(MAX_ATTEMPTS);
  });

  it('starts over after a successful login', async () => {
    for (let i = 0; i <= MAX_ATTEMPTS; i++) await registerAttempt(storage.db, '4.4.4.4', NOW);
    await clearAttempts(storage.db, '4.4.4.4');
    expect(await registerAttempt(storage.db, '4.4.4.4', NOW)).toBe(true);
  });

  it('throttles everyone after many failures in total', async () => {
    for (let i = 0; i < MAX_GLOBAL_FAILURES - 1; i++) await registerFailure(storage.db, NOW);
    expect(await globallyLimited(storage.db, NOW)).toBe(false);
    await registerFailure(storage.db, NOW);
    expect(await globallyLimited(storage.db, NOW)).toBe(true);
    expect(await globallyLimited(storage.db, NOW + ATTEMPT_WINDOW_MS)).toBe(false);
  });

  it('ends a session on sign-out, on the server', async () => {
    const now = Date.now();
    const token = await createSession(secrets, now);
    expect(await isSignedIn(secrets, storage.db, token, now)).toBe(true);
    await revokeSession(secrets, storage.db, token, now);
    expect(await isSignedIn(secrets, storage.db, token, now)).toBe(false);
    expect(await isSignedIn(secrets, storage.db, await createSession(secrets, now + 1), now)).toBe(true);
  });

  it('groups IPv6 addresses by /64', () => {
    expect(clientKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2');
    expect(clientKey('2001:0DB8:0001:0002::ffff')).toBe('2001:db8:1:2');
    expect(clientKey('2001:db8::1')).toBe('2001:db8:0:0');
    expect(clientKey('203.0.113.9')).toBe('203.0.113.9');
  });
});
