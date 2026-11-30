import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeAll, expect, it } from 'vitest';

beforeAll(() => { if (!existsSync('dist/index.js')) execSync('npx tsc -p tsconfig.build.json', { stdio: 'inherit' }); });

const connect = async () => {
  const { createServer } = await import('../mcp/server.mjs');
  const { server, state, sim } = await createServer();
  const client = new Client({ name: 'test', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, state, sim };
};
const call = async (client: any, name: string, args = {}) =>
  (await client.callTool({ name, arguments: args })).content[0].text;

it('lists the Continuum tools', async () => {
  const { client } = await connect();
  const tools = await client.listTools();
  expect(tools.tools.map(t => t.name).sort()).toEqual(
    ['break_device', 'fix_device', 'read_log', 'resume', 'run_task', 'set_cloud_quota', 'set_network', 'task_status']);
});

it('healthy device: the whole task runs on it, and the log says so', async () => {
  const { client } = await connect();
  const out = await call(client, 'run_task', { input: 'The launch moved to Thursday.' });
  expect(out).toMatch(/Finished\. Stages: extract → device, summarize → device, polish → cloud/);
  const log = await call(client, 'read_log');
  expect(log).toContain('extract [device] done');
  expect(log).toContain('summarize [device] done');
  expect(log).toContain('polish [cloud] done');
});

it('broken device that still claims to be available: the probe catches it, no attempt is wasted', async () => {
  const { client } = await connect();
  await call(client, 'break_device', { mode: 'lie' });
  const out = await call(client, 'run_task', { input: 'hello' });
  expect(out).toMatch(/Finished\. Stages: extract → cloud/);
  const log = await call(client, 'read_log');
  expect(log).not.toContain('[device]');
  expect(await call(client, 'task_status')).toMatch(/availability still reports available/);
});

it('die-midstream: the stream continues on the cloud from the checkpoint', async () => {
  const { client } = await connect();
  await call(client, 'break_device', { mode: 'die-midstream' });
  const out = await call(client, 'run_task', { input: 'hello' });
  expect(out).toMatch(/summarize stream died on the device and was continued on the cloud/);
  const log = await call(client, 'read_log');
  expect(log).toMatch(/summarize \[device\] fail[\s\S]*summarize \[cloud\] done/);
});

it('cloud 429 with a RetryInfo hint: the run surfaces as resumable, and finishes when the window closes', async () => {
  const { client } = await connect();
  await call(client, 'set_cloud_quota', { on: true, retryDelayS: 2 });
  const out = await call(client, 'run_task', { input: 'hello' });
  expect(out).toMatch(/no usable source \(quota\)/);
  expect(out).toMatch(/stays resumable/);
  await call(client, 'set_cloud_quota', { on: false });
  await new Promise(r => setTimeout(r, 2_200)); // the window is never shorter than the server asked
  const resumed = await call(client, 'resume');
  expect(resumed).toMatch(/polish \[cloud\] done/);
  expect(await call(client, 'task_status')).toMatch(/Cloud quota: ok/);
}, 20_000);

it('offline: the cloud-only stage waits, finishes by itself when the network returns', async () => {
  const { client, state } = await connect();
  state.online = false;
  const out = await call(client, 'run_task', { input: 'hello' });
  expect(out).toMatch(/Still running/);
  state.online = true;
  for (let i = 0; i < 40; i++) {
    const s = await call(client, 'task_status');
    if (/polish/.test(s)) break;
    await new Promise(r => setTimeout(r, 250));
  }
  const log = await call(client, 'read_log');
  expect(log).toContain('waited for the network');
  expect(log).toContain('polish [cloud] done');
}, 20_000);
