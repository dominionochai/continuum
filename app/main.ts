import { getGenerativeModel, InferenceMode } from '@firebase/ai';
import { format, idbStore, observe, policy, runner, spans, type Sim, type Task } from '../src/index.js';
import { chart, type Seg } from './chart.js';
import { ai, banner, deviceSimulated, gen, makeHealth, makeQuota, net, sim, wall } from './setup.js';

const $ = (id: string) => document.getElementById(id)!;
const value = (id: string) => ($(id) as HTMLInputElement).value;
const out = (id: string, text: string, state: 'ok' | 'bad' | 'quiet') => { const e = $(id); e.textContent = text; e.className = state; };
const stockChart = (segs: Seg[]) => chart($('s-stock'), segs);

$('banner').textContent = banner;
($('task') as HTMLTextAreaElement).value =
  'The Q3 launch moved to Thursday because the hardware slipped a week. Budget is approved. Ana owns the rollout, Sam owns comms.';

/* Faults sit below the SDK: the device menu drives the simulated Prompt API, the cloud menu drives the network
   state and a fetch wrapper. Changing a fault also clears what Continuum remembered, so each scenario starts clean. */
let h = makeHealth(), q = makeQuota();
const deviceSel = $('device') as HTMLSelectElement, cloudSel = $('cloud') as HTMLSelectElement;
deviceSel.disabled = !deviceSimulated; // a real on-device model can't be broken from here
deviceSel.onchange = () => {
  sim.prompt = deviceSel.value as Sim['prompt'];
  h = makeHealth();
};
cloudSel.onchange = () => {
  net.forcedOffline = cloudSel.value === 'offline';
  wall.on = cloudSel.value === '429';
  q = makeQuota();
};

/** Only the latest run may write to the screen: a parked older run can finish at any time. */
let current = 0;
/** True while the run on screen is waiting for the network: it will finish by itself. */
export let parked = false;

/* Firebase default: one call with PREFER_ON_DEVICE. It streams when the fault is a mid-answer death,
   because a non-streaming call would never meet that fault. */
const stockRun = async (n: number) => {
  const live = () => n === current;
  const prompt = `Extract the key facts, then write a short polished summary: ${value('task')}`;
  const streaming = deviceSel.value === 'die-midstream';
  const started = Date.now();
  let partial = '';
  out('stock-out', 'Running…', 'quiet');
  stockChart([{ src: 'device', state: 'running', label: 'one call' }]);
  const tick = setInterval(() => {
    if (!live()) return clearInterval(tick);
    const s = Math.round((Date.now() - started) / 1000);
    if (s >= 3) out('stock-out', `Still waiting after ${s}s.`, 'quiet');
  }, 1000);
  try {
    const model = getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE });
    let response;
    if (streaming) {
      const result = await model.generateContentStream(prompt);
      result.response.catch(() => {});
      for await (const chunk of result.stream) partial += chunk.text();
      response = await result.response;
    } else {
      response = (await model.generateContent(prompt)).response;
    }
    if (!live()) return;
    out('stock-out', `OK via ${response.inferenceSource}\n${response.text()}`, 'ok');
    stockChart([{ src: response.inferenceSource === 'on_device' ? 'device' : 'cloud', state: 'done', label: 'one call' }]);
  } catch (e: any) {
    if (!live()) return;
    out('stock-out', `ERROR\n${e.message}${partial ? `\nReceived before the error: “${partial.trim()}”` : ''}`, 'bad');
    // The error doesn't say which backend failed: with a healthy device the call never left it.
    stockChart([{ src: deviceSimulated && deviceSel.value === 'ok' ? 'cloud' : 'device', state: 'fail', label: 'one call', note: 'error' }]);
  } finally {
    clearInterval(tick);
  }
};

/* Continuum: the same job as three checkpointed stages, routed per attempt. */
const store = idbStore('continuum');
const stages = [
  ['extract', (c: any) => gen(c.source, `Extract the key facts: ${c.input}`)],
  ['summarize', (c: any) => gen.stream(c.source, `Write a short summary of: ${c.done.extract.text}`, { saved: c.saved, save: c.save })],
  ['polish', (c: any) => gen(c.source, `Polish the wording: ${c.done.summarize.text}`), { needs: 'cloud' as const }],
];

const render = (task: Task, state: 'running' | 'done' | 'blocked', windowOpen = false) => {
  const { log } = task;
  const done = Object.fromEntries(log.flatMap(e => (e.k === 'done' ? [[e.stage, e.out as any]] : [])));
  const saved = `${Object.keys(done).length} of ${stages.length} stages saved.`;
  const last = log.at(-1);

  const segs: Seg[] = spans(log).map(s => ({
    src: s.source,
    state: s.outcome === 'interrupted' ? 'running' : s.outcome,
    label: s.stage,
    note: s.kind ?? (s.outcome === 'done' && done[s.stage]?.continued ? 'continued' : undefined),
  }));
  if (last?.k === 'wait') segs.push({ src: 'cloud', state: 'waiting', label: last.stage, note: 'waiting' });
  chart($('s-cont'), segs);

  parked = state === 'running' && last?.k === 'wait';
  if (state === 'done') {
    const note = done.summarize?.continued ? ' (the device stream died; the cloud continued from the saved text)' : '';
    out('cont-out', `OK via ${done.polish.via}${note}\n${done.polish.text}`, 'ok');
  } else if (state === 'blocked') {
    const fail = log.filter(e => e.k === 'fail').at(-1);
    out('cont-out', `Blocked${fail ? ` at ${fail.stage}: ${fail.kind} error on the ${fail.source}` : `: no usable source${windowOpen ? ' (the quota window is still open)' : ''}`}.\n${saved} Fix the fault, then press Resume.`, 'bad');
  } else if (last?.k === 'wait') {
    out('cont-out', `Waiting for the network at ${last.stage}. ${saved}\nSet Cloud to “Online” and it finishes without another click.`, 'quiet');
  } else {
    out('cont-out', `Running… ${saved}`, 'quiet');
  }
  out('trace', format(log), 'quiet');
};

const contRun = async (n: number, id: string) => {
  const health = h, quota = q;
  const tasks = runner(store, stages as any, { route: policy(health, { quota, online: net.online }), network: net, ...observe(health, quota) });
  ($('resume') as HTMLButtonElement).hidden = true;
  const show = async (state: 'running' | 'done' | 'blocked') => {
    // A run blocked before its first attempt has nothing stored yet.
    const task = (await store.get(id)) ?? (state === 'running' ? undefined : { id, input: value('task'), log: [] });
    if (!task || n !== current) return;
    render(task, state, quota.exhausted());
    const d = health.state();
    $('status').textContent = `Device: ${d.status} (${d.why}). Cloud quota: ${quota.exhausted() ? 'window open' : 'ok'}.`;
  };
  let settled = false;
  const pending = tasks.run(id, value('task'));
  const watch = setInterval(() => {
    if (settled || n !== current) clearInterval(watch);
    else void show('running');
  }, 200);
  const state = await pending.then(() => 'done' as const, () => 'blocked' as const);
  settled = true;
  clearInterval(watch);
  await show(state);
  if (state === 'blocked' && n === current) {
    const resume = $('resume') as HTMLButtonElement;
    resume.hidden = false;
    resume.onclick = () => void contRun(++current, id); // finished stages are not re-run
  }
};

export const run = async () => {
  const n = ++current;
  parked = false;
  ($('resume') as HTMLButtonElement).hidden = true;
  out('cont-out', 'Running…', 'quiet');
  out('trace', '', 'quiet');
  $('status').textContent = '';
  chart($('s-cont'), []);
  const stock = stockRun(n);
  // A real on-device model aborts an in-flight call when another starts, so there the two take turns.
  if (!deviceSimulated) await Promise.race([stock, new Promise(res => setTimeout(res, 20_000))]);
  if (n === current) void contRun(n, crypto.randomUUID());
};
$('run').onclick = () => void run();
