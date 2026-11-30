import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import { getGenerativeModel, InferenceMode } from '@firebase/ai';
import { format, idbStore, observe, policy, runner, type Sim } from '../src/index.js';
import { ai, banner, gen, h, net, q, sim, wall } from './setup.js';

const $ = (id: string) => document.getElementById(id)!;
const out = (id: string, text: string, cls?: string) => { const e = $(id); e.textContent = text; e.className = cls ?? ''; };

$('banner').textContent = banner;
($('task') as HTMLTextAreaElement).value =
  'The Q3 launch moved to Thursday because the hardware slipped a week. Budget is approved. Ana owns the rollout, Sam owns comms.';

/* Fault panel: the device select drives the sim the SDK sees; the cloud select feeds Continuum's network
   state and a fetch wrapper that hands the REAL SDK an offline failure or a real-shaped 429. Stock Firebase
   sees the same conditions as Continuum — the faults sit below the SDK, not inside Continuum. */
const deviceSel = $('device') as HTMLSelectElement, cloudSel = $('cloud') as HTMLSelectElement;
deviceSel.onchange = () => {
  const v = deviceSel.value as Sim['prompt'] | 'lie';
  sim.prompt = v === 'lie' ? 'throw' : v;
};
cloudSel.onchange = () => {
  net.forcedOffline = cloudSel.value === 'offline';
  wall.on = cloudSel.value === '429';
};

/* Firebase default: the stock one-shot call. */
const stockRun = async () => {
  out('stock-out', 'running...', 'trace');
  try {
    const { response } = await getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE })
      .generateContent(`Extract the key facts, then write a short polished summary: ${($('task') as HTMLTextAreaElement).value}`);
    out('stock-out', `OK via ${response.inferenceSource}\n${response.text()}`, 'ok');
  } catch (e: any) {
    out('stock-out', `ERROR\n${e.message}\nThe error you see is the error your user sees.`);
  }
};

/* Continuum: the same job as checkpointed stages, routed per attempt. */
const store = idbStore('continuum');
const stages = [
  ['extract', (c: any) => gen(c.source, `Extract the key facts: ${c.input}`)],
  ['summarize', (c: any) => gen.stream(c.source, 'Write a short summary.', { saved: c.saved, save: c.save })],
  ['polish', (c: any) => gen(c.source, `Polish the wording: ${(c.done.summarize as { text: string }).text}`), { needs: 'cloud' }],
] as const;
const run = runner(store, stages as any, { route: policy(h, { quota: q, online: net.online }), network: net, ...observe(h, q) });

const statusLine = (extra = '') => {
  const d = h.state();
  $('status').textContent = `Device: ${d.status} (${d.why}). Cloud quota: ${q.exhausted() ? 'window open' : 'ok'}.${extra}`;
};

let pending: Promise<unknown> | undefined;
const contRun = async () => {
  out('cont-out', 'running...', 'trace');
  out('trace', '', 'trace');
  const id = crypto.randomUUID();
  pending = run.run(id, ($('task') as HTMLTextAreaElement).value);
  const settled = await Promise.race([
    pending.then(() => true, () => true),
    new Promise(res => setTimeout(() => res(false), 2_500)),
  ]);
  const finish = async () => {
    const res = (await store.get(id))!;
    const s = (res.log.find(e => e.k === 'done' && e.stage === 'summarize') as any)?.out as { text: string; via: string; continued?: boolean } | undefined;
    const err = res.log.filter(e => e.k === 'fail').at(-1);
    if (s) {
      out('cont-out', `OK via ${s.via}${s.continued ? ' (stream died on the device, continued on the cloud from the checkpoint)' : ''}\n${s.text}`, 'ok');
    } else if (err) {
      out('cont-out', `Waiting or blocked: last failure was ${err.kind} on ${err.source}.\nThe task is checkpointed — it resumes by itself, or when the condition clears.`, 'trace');
    }
    out('trace', format(res.log), 'trace');
    statusLine(' Stage results come from the log, never from a guess.');
  };
  if (!settled) {
    out('cont-out', 'Waiting: the cloud-only stage is parked until the network (or quota window) comes back.\nNo button. No reload. Flip the Cloud select back and watch it finish by itself.', 'trace');
    void pending!.then(finish, finish);
  } else {
    await finish();
  }
};

$('run-stock').onclick = () => void stockRun();
$('run-cont').onclick = () => void contRun();

$('copy-cfg').onclick = async () => {
  await navigator.clipboard.writeText($('cfg').textContent ?? '');
  $('copy-cfg').textContent = 'Copied';
  setTimeout(() => { $('copy-cfg').textContent = 'Copy config'; }, 1500);
};

$('copy-code').onclick = async () => {
  await navigator.clipboard.writeText($('code').textContent ?? '');
  $('copy-code').textContent = 'Copied';
  setTimeout(() => { $('copy-code').textContent = 'Copy code'; }, 1500);
};
