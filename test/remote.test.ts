import 'fake-indexeddb/auto';
(globalThis as { self?: unknown }).self ??= globalThis;
import { initializeApp } from '@firebase/app';
import { expect, it } from 'vitest';
import { policyDefaults, readDefaults, remoteDefaults } from '../src/remote.js';

it('readDefaults: unset and invalid keys fall back, valid keys win', () => {
  expect(readDefaults(() => undefined)).toEqual(policyDefaults);
  expect(readDefaults(k => ({ continuumPrefer: 'banana', continuumHealthTtlMs: 'nope', continuumQuotaBaseMs: '-5' }[k] ?? '')))
    .toEqual(policyDefaults);
  expect(readDefaults(k => ({ continuumPrefer: 'cloud', continuumHealthTtlMs: '120000', continuumQuotaBaseMs: '45000', continuumQuotaCapMs: '900000' }[k] ?? '')))
    .toEqual({ prefer: 'cloud', ttlMs: 120_000, baseMs: 45_000, capMs: 900_000 });
});

it('readDefaults: a custom fallback is kept per key, not replaced by the code defaults', () => {
  const fallback = { prefer: 'cloud', ttlMs: 1000, baseMs: 2000, capMs: 3000 } as const;
  expect(readDefaults(() => undefined, fallback)).toEqual(fallback);
  expect(readDefaults(k => (k === 'continuumPrefer' ? 'device' : undefined), fallback))
    .toEqual({ prefer: 'device', ttlMs: 1000, baseMs: 2000, capMs: 3000 });
});

it('remoteDefaults: a failing fetch (no project, offline) falls back instead of throwing', async () => {
  const wasOnline = navigator.onLine;
  Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
  try {
    globalThis.fetch = async (input: RequestInfo | URL) => {
      if (String(input instanceof Request ? input.url : input).includes('firebaseinstallations')) {
        return new Response(JSON.stringify({ fid: 'test-fid', refreshToken: 'rt', authToken: { token: 'tok', expiresIn: '86400s' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      throw new Error('offline');
    };
    const app = initializeApp({ apiKey: 'k', projectId: 'p', appId: 'a' }, 'rc-sim');
    await expect(remoteDefaults(app)).resolves.toEqual(policyDefaults);
  } finally {
    Object.defineProperty(globalThis.navigator, 'onLine', { value: wasOnline, configurable: true });
  }
}, 20_000);
