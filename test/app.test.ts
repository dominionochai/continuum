// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const page = readFileSync('app/index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const el = (id: string) => document.getElementById(id)!;
const load = async () => { vi.resetModules(); document.body.innerHTML = page; await import('../app/main.js'); };
const pick = (id: string, value: string) => { const e = el(id) as HTMLSelectElement; e.value = value; e.dispatchEvent(new Event('change')); };

beforeEach(() => localStorage.clear());
afterEach(() => delete (globalThis as any).LanguageModel);

it('the page is honest about simulation', async () => {
  await load();
  expect(el('banner').textContent).toMatch(/^SIMULATED/);
});

it('device crashes: stock surfaces the error to the user; Continuum\'s probe catches it first and completes on the cloud', async () => {
  await load();
  pick('device', 'throw');
  el('run').click();
  await vi.waitFor(() => expect(el('stock-out').textContent).toMatch(/^ERROR[\s\S]*simulated crash/));
  await vi.waitFor(() => expect(el('cont-out').textContent).toMatch(/^OK via in_cloud/), { timeout: 5000 });
  expect(el('trace').textContent).not.toContain('[device]');
  expect(el('trace').textContent).toContain('polish [cloud] done');
  expect(el('status').textContent).toMatch(/Device: unhealthy/);
});

it('cloud offline: the cloud-only stage waits, then finishes by itself when the network returns', async () => {
  await load();
  pick('cloud', 'offline');
  el('run').click();
  await vi.waitFor(() => expect(el('cont-out').textContent).toMatch(/^Waiting for the network at polish/), { timeout: 5000 });
  pick('cloud', 'ok');
  await vi.waitFor(() => expect(el('cont-out').textContent).toMatch(/^OK via in_cloud/), { timeout: 5000 });
});

it('after a 429 blocks the task, Resume finishes it without re-running finished stages', async () => {
  await load();
  pick('cloud', '429');
  el('run').click();
  await vi.waitFor(() => expect(el('resume').hidden).toBe(false), { timeout: 8000 });
  pick('cloud', 'ok');
  el('resume').click();
  await vi.waitFor(() => expect(el('cont-out').textContent).toMatch(/^OK via in_cloud/), { timeout: 5000 });
  expect(el('trace').textContent!.match(/extract \[device\] done/g)).toHaveLength(1);
}, 15_000);

it('broken device + 429 wall: stock shows one error; Continuum records the quota wall and stays resumable', async () => {
  await load();
  pick('device', 'throw');
  pick('cloud', '429');
  el('run').click();
  await vi.waitFor(() => expect(el('stock-out').textContent).toMatch(/^ERROR[\s\S]*simulated crash/));
  await vi.waitFor(() => expect(el('trace').textContent).toMatch(/fail:quota/), { timeout: 8000 });
  expect(el('cont-out').textContent).toMatch(/blocked|Waiting/i);
  expect(el('status').textContent).toMatch(/window open/);
}, 15_000);
