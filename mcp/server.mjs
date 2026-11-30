// Continuum MCP server: the real library (runner, health, quota, policy, traces) driven over MCP, so any MCP
// client can run a multi-stage task, break the device or the network while it runs, check status, resume, and
// read the log. The orchestration is the real code; the two sources are simulated stand-ins for Gemini Nano
// and the cloud, and every tool says so. Build first: npm run build (or npm run mcp).
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { pathToFileURL } from 'node:url';

const SIM_NOTE = 'Sources are simulated (fake on-device model, stubbed cloud). The checkpointing, health memory, routing, classification and traces are Continuum\'s real library code.';

export async function createServer() {
  const lib = await import('../dist/index.js');
  const { fakeLanguageModel, format, health, observe, policy, quota, recoveries, runner, spans, within } = lib;

  const sim = { availability: 'available', prompt: 'ok' };
  const lm = fakeLanguageModel(sim);
  const state = { online: true, quotaOn: false, retryDelayS: 2 };
  const net = {
    online: () => state.online,
    whenOnline: () => new Promise(res => { const t = setInterval(() => state.online && (clearInterval(t), res()), 100); }),
  };

  const memoryStore = () => {
    const m = new Map();
    return {
      get: async id => structuredClone(m.get(id)),
      put: async t => void m.set(t.id, structuredClone(t)),
      ids: async () => [...m.keys()],
    };
  };
  const store = memoryStore();

  const quotaError = s => Object.assign(new Error('429 RESOURCE_EXHAUSTED (simulated)'), {
    name: 'FirebaseError', code: 'failed-precondition',
    customErrorData: { status: 429, errorDetails: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: `${s}s` }] },
  });

  const device = {
    async generate(prompt) {
      const s = await lm.create();
      try { return await within(s.prompt(prompt).then(text => ({ text, via: 'on_device' })), 5_000); } finally { s.destroy(); }
    },
    async stream(prompt, { saved, save, onChunk } = {}) {
      const s = await lm.create();
      try {
        const asked = saved ? `${prompt}\n\nYour answer was cut off. This is what you had written so far:\n${saved}\n\nContinue from exactly where it stops, without repeating anything.` : prompt;
        const reader = s.promptStreaming(asked).getReader();
        let text = saved ?? '';
        for (;;) {
          const { value, done } = await within(reader.read(), 5_000);
          if (done) break;
          text += value;
          save?.(text);
          onChunk?.();
        }
        return { text, via: 'on_device', continued: Boolean(saved) };
      } finally { s.destroy(); }
    },
  };
  const cloud = {
    async generate(prompt) {
      if (!state.online) throw Object.assign(new Error('Failed to fetch (simulated offline)'), { name: 'FirebaseError', code: 'error' });
      if (state.quotaOn) throw quotaError(state.retryDelayS);
      return { text: `cloud answer (${prompt.length} chars in, worked as asked)`, via: 'in_cloud' };
    },
    async stream(prompt, opts = {}) {
      if (!state.online) throw Object.assign(new Error('Failed to fetch (simulated offline)'), { name: 'FirebaseError', code: 'error' });
      if (state.quotaOn) throw quotaError(state.retryDelayS);
      const parts = ['cloud answer', ' continued on the cloud'];
      let text = opts.saved ?? '';
      for (const p of parts) { text += p; opts.save?.(text); }
      return { text, via: 'in_cloud', continued: Boolean(opts.saved) };
    },
  };
  const gen = Object.assign(
    (source, prompt) => (source === 'device' ? device.generate(prompt) : cloud.generate(prompt)),
    { stream: (source, prompt, opts) => (source === 'device' ? device.stream(prompt, opts) : cloud.stream(prompt, opts)) },
  );

  const h = health(lm, { probe: () => device.generate('Reply with: ok'), probeMs: 2_000, ttl: 30_000 });
  const q = quota({ base: 2_000, cap: 10_000 });
  const makeStages = () => [
    ['extract', c => gen(c.source, `Extract the key facts: ${c.input}`)],
    ['summarize', c => gen.stream(c.source, 'Write a short summary.', { saved: c.saved, save: c.save })],
    ['polish', c => gen(c.source, `Polish the wording: ${(c.done.summarize ?? { text: '' }).text}`), { needs: 'cloud' }],
  ];
  const r = runner(store, makeStages(), {
    route: policy(h, { quota: q, online: () => state.online }),
    network: net,
    ...observe(h, q),
  });

  let last = undefined;
  const taskLog = async () => {
    if (last === undefined) return undefined;
    return (await store.get(last)) ?? undefined;
  };
  const stagesDone = log => log.filter(e => e.k === 'done').map(e => e.stage);
  const settle = (p, ms) => Promise.race([
    p.then(v => ({ settled: true, v }), e => ({ settled: true, error: e })),
    new Promise(res => setTimeout(() => res({ settled: false }), ms)),
  ]);

  const server = new McpServer({ name: 'continuum', version: '0.1.0' });

  server.registerTool('run_task', {
    title: 'Run a task through Continuum',
    description: `Runs a three-stage task (extract → summarize → polish) through Continuum's real runner: health probe, per-attempt routing, checkpoints, mid-stream failover. Returns the result and which source served each stage. ${SIM_NOTE}`,
    inputSchema: { input: z.string().describe('The text to run the task on') },
  }, async ({ input }) => {
    const id = `task-${Math.random().toString(36).slice(2, 8)}`;
    last = id;
    const res = await settle(r.run(id, input), 6_000);
    if (!res.settled) return { content: [{ type: 'text', text: 'Still running (likely waiting out an offline or quota window). It finishes by itself — call task_status, or read_log to see why.' }] };
    if (res.error) return { content: [{ type: 'text', text: `ERROR\n${res.error.message}\n\nThe task stays resumable: call resume().\n\n${await traceText()}` }] };
    const log = (await store.get(id))?.log ?? [];
    const used = [...new Set(log.filter(e => e.k === 'done').map(e => e.stage + ' → ' + e.source))].join(', ');
    const w = res.v.summarize ?? {};
    return { content: [{ type: 'text', text: `Finished. Stages: ${used}.${w.continued ? ' The summarize stream died on the device and was continued on the cloud from the checkpoint.' : ''}\n\n${w.text ?? ''}\n\n${await traceText()}` }] };
  });

  server.registerTool('task_status', {
    title: 'Check Continuum status',
    description: 'Task progress (which stages finished, whether anything is unfinished and why), device health (probe result, distrusted until when), quota window, network, and the current fault settings.',
    inputSchema: {},
  }, async () => {
    const t = await taskLog();
    const hd = h.state();
    const qs = q.state();
    const lines = [
      `Device fault: ${sim.prompt === 'ok' ? 'none' : sim.prompt}${sim.prompt === 'throw' && sim.availability === 'available' ? ' (availability still reports available — the lie Continuum probes for)' : ''}`,
      `Network: ${state.online ? 'online' : 'OFFLINE'}. Cloud quota: ${state.quotaOn ? `429s with a ${state.retryDelayS}s retry hint` : 'ok'}${qs.exhausted ? `; window open for ${Math.max(0, Math.round((qs.until - Date.now()) / 1000))}s` : ''}.`,
      `Device health: ${hd.status} (${hd.why}), re-checked in ${Math.max(0, Math.round((hd.until - Date.now()) / 1000))}s.`,
      t ? `Task ${t.id}: done stages [${stagesDone(t.log).join(', ') || 'none'}], ${t.log.filter(e => e.k === 'fail').length} failed attempt(s).` : 'No task run yet.',
    ];
    return { content: [{ type: 'text', text: lines.join('\n') }] };
  });

  server.registerTool('resume', {
    title: 'Resume unfinished tasks',
    description: 'Resumes every unfinished task from its checkpoint log. Finished stages are never re-run.',
    inputSchema: {},
  }, async () => {
    const res = await settle(r.resumeAll(), 6_000);
    if (res.settled && !res.error) {
      const t = await taskLog();
      return { content: [{ type: 'text', text: `Resumed. Done stages: [${stagesDone(t?.log ?? []).join(', ') || 'none'}].\n\n${await traceText()}` }] };
    }
    return { content: [{ type: 'text', text: res.error ? `Resume surfaced: ${res.error.message}` : 'Still resuming (waiting on the network or a quota window) — call task_status.' }] };
  });

  server.registerTool('read_log', {
    title: 'Read the Continuum log',
    description: 'The append-only attempt log of the last task — every routing decision, failure, and fallback, labeled as it happened. Includes derived spans and recoveries.',
    inputSchema: {},
  }, async () => ({ content: [{ type: 'text', text: await traceText() }] }));

  server.registerTool('break_device', {
    title: 'Break the on-device model',
    description: `Fault-injects the on-device source, exactly like the demo pages do. Modes: throw (every device call fails), hang (never settles — Continuum times it out), die-midstream (a stream dies after its first chunk — exercises mid-answer failover), lie (every call fails while availability() still reports available — the health probe catches this). ${SIM_NOTE}`,
    inputSchema: { mode: z.enum(['throw', 'hang', 'die-midstream', 'lie']) },
  }, async ({ mode }) => {
    sim.prompt = mode === 'lie' ? 'throw' : mode;
    return { content: [{ type: 'text', text: `Device fault set: ${mode}. Availability still reports: ${sim.availability}. The next task/attempt sees this.` }] };
  });

  server.registerTool('fix_device', {
    title: 'Fix the on-device model',
    description: 'Clears the device fault and restores a truthful availability signal.',
    inputSchema: {},
  }, async () => {
    sim.prompt = 'ok';
    sim.availability = 'available';
    return { content: [{ type: 'text', text: 'Device fixed: calls succeed and availability is truthful again.' }] };
  });

  server.registerTool('set_network', {
    title: 'Turn the network on or off',
    description: 'Offline, cloud-only stages wait (recorded in the log) and finish by themselves when the network returns. No resume button needed.',
    inputSchema: { online: z.boolean() },
  }, async ({ online }) => {
    state.online = online;
    return { content: [{ type: 'text', text: `Network ${online ? 'back online — waiting tasks carry on by themselves' : 'OFFLINE — cloud-only stages will wait and finish later'}.` }] };
  });

  server.registerTool('set_cloud_quota', {
    title: 'Make the cloud return 429s',
    description: `Every cloud call fails with a real-shaped 429 carrying a RetryInfo hint (google.rpc.RetryInfo), like mlkit#1070's quota wall. Continuum opens a window from the server's own hint and routes around it. ${SIM_NOTE}`,
    inputSchema: { on: z.boolean(), retryDelayS: z.number().int().min(1).max(60).optional() },
  }, async ({ on, retryDelayS }) => {
    state.quotaOn = on;
    if (retryDelayS) state.retryDelayS = retryDelayS;
    return { content: [{ type: 'text', text: on ? `Cloud now 429s with a ${state.retryDelayS}s retry hint. Continuum pauses cloud for that long (doubling on repeats) and uses the device if it is healthy.` : 'Cloud quota cleared.' }] };
  });

  async function traceText() {
    const t = await taskLog();
    const log = t?.log ?? [];
    const sp = spans(log), rc = recoveries(log);
    return `${format(log)}\n\n${sp.length} span(s), ${rc.length} fallback(s)${rc.length ? ': ' + rc.map(x => `${x.stage}: ${x.from} → ${x.to} after ${x.cause}`).join('; ') : ''}.`;
  }

  return { server, state, sim, h, q, runner: r };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server } = await createServer();
  await server.connect(new StdioServerTransport());
}
