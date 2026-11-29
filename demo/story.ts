import { getGenerativeModel, InferenceMode } from '@firebase/ai';
import { fit, format, health, idbStore, observe, policy, quota, recoveries, runner, sensitive, spans, type Ctx, type Source, type Stage, type Store } from '../src/index.js';
import { firebaseGenerate } from '../src/firebase.js';
import { ai, banner, net, sim } from './setup.js';
import { fault, installFaults, LONG, PROBE } from './inject.js';

installFaults();
// Created after installFaults: the SDK's Chrome adapter captures globalThis.LanguageModel when the model is built,
// so Continuum must see the same proxied device — faults and all — that stock Firebase sees.
const gen = firebaseGenerate(ai, { deviceTimeoutMs: 20_000 });

const $ = (id: string) => document.getElementById(id)!;
const out = (id: string, text: string) => ($(id).textContent = text);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const pace = new URLSearchParams(location.search).has('fast') ? 0 : 140;
const mem = (): Store => {
  const m = new Map<string, { id: string; log: unknown[]; saved?: Record<string, unknown> }>();
  return { get: async id => m.get(id) as any, put: async t => void m.set(t.id, t as any), ids: async () => [...m.keys()] };
};
$('banner').textContent = banner;
const line = (m: string) => {
  const el = $('log');
  el.textContent = `${el.textContent ? el.textContent + '\n' : ''}${m}`;
};
const reset = () => {
  fault.mode = 'none';
  fault.killed = false;
  sim.availability = 'available';
  sim.prompt = 'ok';
};

const fresh = () => ({
  hh: health((window as any).LanguageModel, { probe: () => gen('device', PROBE, { timeoutMs: 5000 }) }),
  qq: quota({ base: 4000, cap: 8000 }),
});
const task = (store: Store, stages: Stage<unknown>[], hooks: { onFail?: (e: unknown, s: Source, k: string) => void; onDone?: (s: Source) => void } = {}, prefer: 'device' | 'cloud' = 'device') => {
  const { hh, qq } = fresh();
  const o = observe(hh, qq);
  return {
    r: runner(store, stages, {
      route: policy(hh, { quota: qq, prefer, online: net.online }), network: net,
      onFail: (e, s, k) => { o.onFail(e, s, k); hooks.onFail?.(e, s, k); },
      onDone: s => { o.onDone(s); hooks.onDone?.(s); },
    }),
    hh, qq,
  };
};

/* ---------- 0:00 Repeat: the same request, 20 times ---------- */
const N = 20;
const PROMPT = `Extract the key facts: ${LONG}`;
const grid = (id: string) => { $(id).innerHTML = ''; return id; };
const mark = (id: string, kind: 'kept' | 'lost') => { const c = document.createElement('i'); c.className = kind; $(id).appendChild(c); };

$('go').onclick = async () => {
  reset();
  fault.mode = 'throw';
  const go = $('go') as HTMLButtonElement;
  go.disabled = true;
  out('verdict', '');
  const stockRow = grid('cells-stock'), contRow = grid('cells-cont');

  line(`[run] sending the same request ${N}×, device fault: passes the check, rejects the work`);
  const stock = getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE });
  let sOk = 0;
  for (let i = 0; i < N; i++) {
    try { await stock.generateContent(PROMPT); sOk++; mark(stockRow, 'kept'); }
    catch { mark(stockRow, 'lost'); }
    out('count-stock', `${sOk} of ${N}`);
    await sleep(pace);
  }
  line(`[stock] done: ${sOk} of ${N} answered`);

  const s = mem();
  let fail = 0, ok = 0, at = 0;
  const { r } = task(s, Array.from({ length: N }, (_, i) => ['r' + i, async (c: Ctx<unknown>) => gen(c.source, PROMPT)] as Stage<unknown>), {
    onFail: (e, src, k) => { fail++; at++; mark(contRow, 'lost'); out('count-cont', `${ok} of ${N}`); line(`[continuum] attempt lost on ${src} (${k}: ${String(e).slice(0, 70)})`); },
    onDone: src => { ok++; at++; mark(contRow, 'kept'); out('count-cont', `${ok} of ${N}`); if (ok === 1 && src === 'cloud') line('[continuum] device distrusted — everything after this goes to the cloud'); },
  });
  try { await r.run(crypto.randomUUID()); } catch (e: any) { out('verdict', `Continuum run failed: ${e?.name}: ${e?.message}`); }
  fault.mode = 'none';
  out('verdict', `Stock: ${N - sOk} failed device attempts. Continuum: ${fail}, then it stopped trying.`);
  $('verdict').className = fail < N - sOk ? 'ok' : '';
  line(`[continuum] done: ${ok} of ${N} answered, ${fail} device attempt(s), then routed around`);
};
/* ---------- the wall: a fetch-level quota, below the SDK, only while the wall demo runs ---------- */
let wallOn = false, cloudCalls = 0;
const LIMIT = 3;
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (wallOn && /enerateContent/.test(url) && ++cloudCalls > LIMIT) {
    line(`[network] cloud call rejected: 429 RESOURCE_EXHAUSTED, RetryInfo 4s`);
    return new Response(JSON.stringify({
      error: {
        code: 429, message: 'Resource exhausted: per-minute quota.', status: 'RESOURCE_EXHAUSTED',
        details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '4s' }],
      },
    }), { status: 429, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(input, init);
};
const eight = (): Stage<unknown>[] => Array.from({ length: 8 }, (_, i) => ['p' + i, async (c: Ctx<unknown>) => gen(c.source, `Say something, part ${i + 1}.`)] as Stage<unknown>);

$('q-stock').onclick = async () => {
  reset();
  wallOn = true;
  cloudCalls = 0;
  out('q-out', 'running...');
  const stock = getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD });
  const lines: string[] = [];
  for (let i = 1; i <= 8; i++) {
    try { await stock.generateContent(`Say something, part ${i}.`); lines.push(`call ${i}: cloud OK`); }
    catch (e: any) { lines.push(`call ${i}: FAIL [429] ${String(e.message).split('\\n')[0].slice(0, 80)}…`); }
  }
  wallOn = false;
  out('q-out', lines.join('\n') + '\n\nNo signal anything changed. Nothing routed around it.');
};
$('q-cont').onclick = async () => {
  reset();
  wallOn = true;
  cloudCalls = 0;
  out('q-out', 'running...');
  const s1 = mem();
  const { r, qq } = task(s1, eight(), {}, 'cloud');
  const id = crypto.randomUUID();
  try {
    await r.run(id);
    out('q-out', `All 8 answered. Quota window ${qq.state().exhausted ? 'open' : 'closed'} — set from the server's own RetryInfo hint; the calls it covered went to the device.`);
  } catch (e: any) { out('q-out', `ERROR\n${e.message}`); }
  wallOn = false;
  out('q-trace', format(((await s1.get(id)) as any)?.log ?? []));
};

/* ---------- the leak: dispatch-time policy ---------- */
const LETTER = 'Summary request. The letter says: patient Ada Okafor, diagnosis type 2 diabetes, prescription metformin. ' +
  'Her bank statement (account number 4023-8817) shows the copayment was paid on the 3rd.';
const sgen = sensitive(gen, undefined, { log: line });

$('p-stock').onclick = async () => {
  reset();
  out('p-out', 'running...');
  try {
    const r = await gen('cloud', LETTER);
    out('p-out', `Sent and answered via ${r.via}.\nThe letter left this device. Nothing above debug level said so.`);
  } catch (e: any) { out('p-out', `ERROR\n${e.message}`); }
};
$('p-cont').onclick = async () => {
  reset();
  out('p-out', 'running...');
  const s2 = mem();
  const { r } = task(s2, [['report', async (c: Ctx<unknown>) => {
    try { return await sgen('cloud', LETTER); }
    catch (e: any) {
      if (e?.name !== 'SensitiveBlocked') throw e;
      return await sgen('device', LETTER);
    }
  }]]);
  const id = crypto.randomUUID();
  try {
    const res = await r.run(id);
    out('p-out', `Answered via ${(res.report as any).via} — the cloud dispatch was refused before it left, and the same letter was served on the device.`);
  } catch (e: any) { out('p-out', `ERROR\n${e.message}`); }
  out('q-trace', format(((await s2.get(id)) as any)?.log ?? []));
};

/* ---------- the window: a 9k-token history in a 6k-token budget ---------- */
$('b-run').onclick = () => {
  const history = (LONG + '\n\n').repeat(50);
  const tokens = Math.ceil(history.length / 4);
  const r = fit(history, 6000);
  out('b-out', `history: ${history.length} chars (~${tokens} tokens) vs a 6,000-token on-device window\n` +
    `fitted: ${r.fitted}, now ~${Math.ceil(r.text.length / 4)} tokens, ${r.omittedChars} chars of the middle omitted — head (instructions) and tail (recent turns) kept.`);
  line('[continuum] history fitted to the on-device window: head and tail kept, the middle marked');
};

/* ---------- observed, once ---------- */
$('o-run').onclick = async () => {
  reset();
  fault.mode = 'throw';
  out('o-stats', 'running...');
  const s4 = mem();
  const { r } = task(s4, [
    ['extract', async (c: Ctx<unknown>) => gen(c.source, `Extract the key facts: ${LONG}`)],
    ['summarize', async (c: Ctx<unknown>) => gen(c.source, `Summarize: ${(c.done.extract as { text: string }).text}`)],
    ['polish', async (c: Ctx<unknown>) => gen(c.source, `Polish the wording: ${(c.done.summarize as { text: string }).text}`), { needs: 'cloud' }],
  ]);
  const id = crypto.randomUUID();
  try {
    await r.run(id);
    const log = ((await s4.get(id)) as any)?.log ?? [];
    const sp = spans(log), rc = recoveries(log);
    out('o-stats', `${sp.length} spans, ${rc.length} fallback (${rc.map(x => `${x.stage}: ${x.from} → ${x.to} after ${x.cause}`).join('; ')}). Recorded as it happened — no model was asked to confess anything.`);
  } catch (e: any) { out('o-stats', `ERROR\n${e.message}`); }
  out('o-trace', format(((await s4.get(id)) as any)?.log ?? []));
  fault.mode = 'none';
};

/* ---------- the task that survives the page ---------- */
const pstore = idbStore('continuum-story');
const writeStages = (): Stage<unknown>[] => [
  ['extract', async (c: Ctx<unknown>) => gen(c.source, `Extract the key facts: ${LONG}`)],
  ['write', (c: Ctx<unknown>) => gen.stream(c.source, 'Write the full summary.', { saved: c.saved, save: c.save })],
];
$('s-start').onclick = async () => {
  reset();
  out('s-out', 'running (stock Firebase keeps no state: a reload here discards the run)...');
  const { r } = task(pstore, writeStages());
  setTimeout(() => { fault.killed = true; line('[fault] device killed mid-answer'); }, 1000);
  try {
    const res = await r.run('letter-42');
    const w = res.write as { continued?: boolean };
    out('s-out', `Finished. The write stage ${w.continued ? 'was continued on the cloud from the device\'s own checkpoint' : 'completed on one attempt'}. Reload the page: it will not re-run.`);
  } catch (e: any) { out('s-out', `ERROR\n${e.message}\nThe task stays resumable — reload and it picks up from the log.`); }
  out('s-trace', format(((await pstore.get('letter-42')) as any)?.log ?? []));
};
{
  const t = (await pstore.get('letter-42')) as any;
  const log = t?.log ?? [];
  if (t && !log.some((e: any) => e.k === 'done' && e.stage === 'write')) {
    out('s-out', 'An unfinished task was found in the store — the page died mid-run. Resuming from the checkpoint...');
    const { r } = task(pstore, writeStages());
    await r.resumeAll();
    out('s-out', 'Resumed and finished. Finished stages are never re-run.');
    out('s-trace', format(log));
  }
}
