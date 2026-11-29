import 'fake-indexeddb/auto';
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
  globalThis.fetch = async () => { throw new Error('offline'); };
  const app = initializeApp({ apiKey: 'k', projectId: 'p', appId: 'a' }, 'rc-sim');
  await expect(remoteDefaults(app)).resolves.toEqual(policyDefaults);
});
