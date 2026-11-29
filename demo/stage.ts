import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import { getGenerativeModel, InferenceMode } from '@firebase/ai';
import { health, idbStore, observe, policy, quota, recoveries, runner, spans, sync, type Entry, type Lock, type Remote, type Source, type Stage, type Store, type Task } from '../src/index.js';
import { firebaseGenerate, firebaseWarm } from '../src/firebase.js';
import { within } from '../src/within.js';
import { ai, banner, deviceSimulated, net } from './setup.js';
import { fault, installFaults, PROBE } from './inject.js';
import { chunks, digest, SAMPLE } from './pipeline.js';
import { segsOf, type Seg } from './segs.js';

installFaults();

const $ = (id: string) => document.getElementById(id)!;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const qs = new URLSearchParams(location.search);
const auto = qs.has('auto');
if (qs.has('clean')) document.body.classList.add('clean');
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const fmt = (ms?: number) => (ms === undefined ? 'none' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : undefined);
const text = (id: string, t: string) => ($(id).textContent = t);
const say = (id: string, t: string, cls = '') => { text(id, t); $(id).className = `status ${cls}`.trim(); };

const DOC = 'The meeting moved to Thursday. Budget is approved. Ana owns the launch.';
const HANG_MS = 6000;
const PROMPT = `Summarize this meeting in one short paragraph:\n\n${SAMPLE}`;
const NAMES = ['sections', 'summary', 'polish'];

/* ---------- one Continuum setup: its own health, quota and store ---------- */
function engine({ timeout = 2500, onFail, store = idbStore(`stage-${crypto.randomUUID()}`) as Store, lock }: { timeout?: number; onFail?: (s: Source, kind: string) => void; store?: Store; lock?: Lock } = {}) {
  const gen = firebaseGenerate(ai, { deviceTimeoutMs: timeout });
  const h = health((window as any).LanguageModel, { probe: () => gen('device', PROBE, { timeoutMs: 3000 }), download: firebaseWarm(ai) });
  const q = quota(), o = observe(h, q);
  const tasks = <I,>(stages: Stage<I>[]) =>
    runner(store, stages, {
      route: policy(h, { quota: q, online: net.online }), network: net, lock,
      onFail: (e, s, k) => { o.onFail(e, s, k); onFail?.(s, k); },
      onDone: s => o.onDone(s),
    });
  return { gen, h, store, tasks };
}

/* ---------- the picture: lanes on one shared time axis ---------- */
interface Lane { who: string; segs: () => Seg[]; note?: () => string }

const servedBy = (r: { response: { inferenceSource?: string } }) => (r.response.inferenceSource === 'on_device' ? 'device' : 'cloud');

/** Times a call the page makes itself (the stock side has no log): live while it runs, kept or lost after. */
async function timed(segs: Seg[], label: string, fn: () => Promise<unknown>) {
  const s: Seg = { at: Date.now(), kind: 'live', label };
  segs.push(s);
  try { const v = await within(fn(), HANG_MS); if (typeof v === 'string') s.label = v; s.kind = 'kept'; return { ok: true as const, hung: false }; }
  catch (e: any) { s.kind = 'lost'; return { ok: false as const, hung: e?.name === 'TimeoutError', error: e }; }
  finally { s.end = Date.now(); }
}

let epoch = 0;
const live = (e: number) => e === epoch;
function lanes(rows: Lane[], e: number) {
  const t0 = Date.now(), host = $('lanes');
  const draw = () => {
    const now = Date.now(), span = Math.max(4000, now - t0 + 400), x = (t: number) => `${(Math.max(0, t - t0) / span) * 100}%`;
    const room = Math.max(300, host.clientWidth - 170), fits = (s: Seg) => ((s.end ?? now) - s.at) / span * room >= 12 + 7 * (s.label?.length ?? 0);
    const step = span > 24000 ? 5000 : span > 10000 ? 2000 : 1000;
    const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, k) => `<span style="left:${x(t0 + k * step)}">${(k * step) / 1000} s</span>`).join('');
    host.innerHTML = rows.map(r => `<div class="lane"><div class="who">${r.who}</div><div class="track">${r.segs().map(s =>
      `<i class="seg ${s.kind}" style="left:${x(s.at)};width:calc(${x(s.end ?? now)} - ${x(s.at)})" title="${esc(s.title ?? s.label ?? '')}">${s.label && fits(s) ? `<b>${esc(s.label)}</b>` : ''}</i>`).join('')}</div><div class="note">${esc(r.note?.() ?? '')}</div></div>`).join('')
      + `<div class="axis"><div></div><div class="ticks">${ticks}</div></div>`;
  };
  draw();
  const t = setInterval(() => (live(e) ? draw() : clearInterval(t)), 90);
}

const diags: Record<string, { store: Store; id: string; h: ReturnType<typeof health> }> = {};
interface Counters { ok: number; dev: number; hang: number; t: number[] }
let lastRun: { stock: Counters; cont: Counters } | undefined;
let actions: { kill?: () => void; closeA?: () => void; openB?: () => void } = {};

/* ---------- 1. the same request, twenty times ---------- */
const scene1 = {
  title: 'Repeat',
  head: "Same request, 20 times, with the device failing after it says it's ready.",
  html: '<div class="lanes" id="lanes"></div>',
  foot: "Both sides get the same prompt and the same injected fault. For stock, each rejected call is one failed device attempt, and a call silent for 6 s counts as a hang. Continuum's counts come from its own attempt log.",
  async run(e: number) {
    fault.mode = 'throw';
    text('fault', 'We make the device pass its health check, then reject every real request.');
    const N = 20, GAP = 120, prompt = `Extract the key facts: ${DOC}`;
    const S = { stock: { ok: 0, dev: 0, hang: 0, t: [] as number[] }, cont: { ok: 0, dev: 0, hang: 0, t: [] as number[] } };
    const line = (c: Counters) => `${c.ok} of ${N} answered. ${c.dev} failed device attempts. ${c.hang} hangs.${c.t.length ? ` Median ${fmt(median(c.t))}.` : ''}`;
    const stockSegs: Seg[] = [], logs: Entry[][] = [];
    let current: Seg | undefined;
    lanes([
      { who: 'Firebase default', segs: () => stockSegs, note: () => line(S.stock) },
      { who: 'Continuum', segs: () => [...logs.flatMap(l => segsOf(l, { running: false })), ...(current ? [current] : [])], note: () => line(S.cont) },
    ], e);

    const eng = engine({ timeout: 2000, onFail: (s, kind) => { if (s === 'device') { S.cont.dev++; if (kind === 'timeout') S.cont.hang++; } } });
    const run = eng.tasks<string>([['extract', c => eng.gen(c.source, `Extract the key facts: ${c.input}`)]]);
    const stock = getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE });
    const left = (async () => {
      for (let i = 0; i < N && live(e); i++) {
        const t0 = Date.now(), r = await timed(stockSegs, 'device', async () => servedBy(await stock.generateContent(prompt)));
        if (r.ok) { S.stock.ok++; S.stock.t.push(Date.now() - t0); } else { S.stock.dev++; if (r.hung) S.stock.hang++; }
        await sleep(GAP);
      }
    })();
    const right = (async () => {
      for (let i = 0; i < N && live(e); i++) {
        const t0 = Date.now(), id = crypto.randomUUID();
        current = { at: t0, kind: 'live' };
        try { await run.run(id, DOC); S.cont.ok++; S.cont.t.push(Date.now() - t0); } catch { /* counted as not answered */ }
        current = undefined;
        const task = await eng.store.get(id);
        if (task) { logs.push(task.log); diags.Repeat = { store: eng.store, id, h: eng.h }; }
        await sleep(GAP);
      }
    })();
    await Promise.all([left, right]);
    if (live(e)) lastRun = { stock: S.stock, cont: S.cont };
  },
};

/* ---------- 2. the device dies partway through an answer ---------- */
const scene2 = {
  title: 'Failover',
  head: 'The device dies partway through an answer.',
  html: `<div class="pair">
    <div><h2>Firebase default</h2><div class="stream" id="a-text"></div><p class="status" id="a-status"></p></div>
    <div><h2>Continuum</h2><div class="stream" id="b-text"></div><p class="status" id="b-status"></p></div>
  </div><div class="lanes" id="lanes"></div>`,
  foot: 'The device is killed on both sides at the same moment. Green words were written by the cloud, continuing from the text Continuum had saved.',
  async run(e: number) {
    fault.mode = 'none'; fault.killed = false;
    text('fault', 'We kill the on-device model while it is part way through writing.');
    const stockSegs: Seg[] = [], sSeg: Seg = { at: Date.now(), kind: 'live', label: 'device' };
    stockSegs.push(sSeg);
    let log: Entry[] = [], finished = false;
    lanes([
      { who: 'Firebase default', segs: () => stockSegs },
      { who: 'Continuum', segs: () => segsOf(log, { running: !finished }) },
    ], e);

    let a = '';
    void (async () => {
      try {
        const r = await getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE }).generateContentStream(PROMPT);
        r.response.catch(() => {}); // when the stream dies this rejects too; the error is shown from the stream
        for await (const c of r.stream) { if (!live(e)) return; a += c.text(); text('a-text', a); }
        sSeg.kind = 'kept'; sSeg.end = Date.now(); say('a-status', 'Done.', 'ok');
      } catch (err: any) {
        sSeg.kind = 'lost'; sSeg.end = Date.now();
        $('a-text').insertAdjacentHTML('beforeend', '<span class="cut"></span>');
        say('a-status', `Error: ${err?.message ?? err}`, 'bad');
      }
    })();

    let lost = false;
    const eng = engine({ onFail: s => { if (s === 'device') { lost = true; say('b-status', 'Device lost. Continuing on the cloud from the saved text.'); } } });
    const id = crypto.randomUUID();
    diags.Failover = { store: eng.store, id, h: eng.h };
    const poll = setInterval(async () => { log = (await eng.store.get(id))?.log ?? log; }, 120);
    const show = (source: Source, t: string, saved: unknown) => {
      const split = source === 'cloud' && typeof saved === 'string' ? saved.length : t.length;
      $('b-text').innerHTML = `${esc(t.slice(0, split))}${split < t.length ? `<span class="cut"></span><span class="by-cloud">${esc(t.slice(split))}</span>` : ''}`;
    };
    const run = eng.tasks<string>([['summary', c => eng.gen.stream(c.source, PROMPT, { saved: c.saved, save: t => { show(c.source, t, c.saved); c.save(t); } })]]);
    actions.kill = () => { fault.killed = true; };
    if (auto) setTimeout(() => live(e) && actions.kill?.(), 2200);
    try { await run.run(id, PROMPT); if (live(e)) say('b-status', lost ? 'Done. Finished on the cloud, nothing re-run.' : 'Done on the device.', 'ok'); }
    catch (err: any) { say('b-status', `Error: ${err?.message ?? err}`, 'bad'); }
    finished = true; clearInterval(poll); log = (await eng.store.get(id))?.log ?? log;
  },
};

/* ---------- 3. the network drops in the middle of a task ---------- */
const scene3 = {
  title: 'Offline',
  head: 'The network drops in the middle of a task.',
  html: '<div class="lanes" id="lanes"></div>',
  foot: 'Three stages: read sections, write the summary, polish it. Polishing needs the cloud on both sides. The left keeps its progress in memory. The right checkpoints every stage to IndexedDB.',
  async run(e: number) {
    fault.mode = 'none'; net.forcedOffline = false; syncNet();
    text('fault', 'We take the network away while the task is running, then give it back.');
    const total = chunks(SAMPLE).length, pause = () => sleep(900);
    const stockSegs: Seg[] = [];
    let aNote = '', bNote = '', log: Entry[] = [], finished = false;
    lanes([
      { who: 'Firebase default', segs: () => stockSegs, note: () => aNote },
      { who: 'Continuum', segs: () => segsOf(log, { by: 'stage', running: !finished }), note: () => bNote },
    ], e);

    void (async () => {
      const dev = getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE }), cloud = getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD });
      let at = '';
      const stage = async (label: string, fn: () => Promise<unknown>) => { at = label; const r = await timed(stockSegs, label, fn); if (!r.ok) throw r.error; };
      try {
        const parts: string[] = [];
        await stage('sections', async () => { for (const piece of chunks(SAMPLE)) { parts.push((await dev.generateContent(`Summarize this section in one sentence:\n\n${piece}`)).response.text()); aNote = `${parts.length} of ${total} sections`; await pause(); if (!live(e)) return; } });
        let summary = '';
        await stage('summary', async () => { for await (const c of (await dev.generateContentStream(`Combine these section summaries into a short summary:\n\n${parts.join('\n')}`)).stream) summary += c.text(); });
        await stage('polish', () => cloud.generateContent(`Improve the wording of this summary without adding facts:\n\n${summary}`));
        aNote = 'Done.';
      } catch { if (live(e)) aNote = `Failed at ${at}. Nothing was saved, so it starts again from the top.`; }
    })();

    const eng = engine(), id = crypto.randomUUID();
    diags.Offline = { store: eng.store, id, h: eng.h };
    const poll = setInterval(async () => {
      log = (await eng.store.get(id))?.log ?? log;
      const waiting = log.at(-1)?.k === 'wait';
      bNote = waiting ? 'Offline. Waiting for the network. It resumes on its own.' : net.forcedOffline ? 'Offline. Still working on the device.' : log.length ? 'Working.' : '';
    }, 120);
    actions.kill = () => { net.forcedOffline = !net.forcedOffline; syncNet(); };
    if (auto) { setTimeout(() => live(e) && !net.forcedOffline && actions.kill?.(), 2000); setTimeout(() => live(e) && net.forcedOffline && actions.kill?.(), 9500); }
    await eng.tasks(digest(eng.gen, pause)).run(id, SAMPLE).catch(() => {});
    finished = true; clearInterval(poll); log = (await eng.store.get(id))?.log ?? log;
    if (live(e)) bNote = 'Done. Nothing was re-run.';
  },
};

/* ---------- 4. start on one device, finish on another ---------- */
function sharedRemote() {
  const tasks = new Map<string, Task>(), leases = new Map<string, { owner: string; until: number }>(), dead = new Set<string>();
  const as = (owner: string): Remote => {
    const guard = () => { if (dead.has(owner)) throw new Error('device closed'); };
    return {
      get: async id => { guard(); const t = tasks.get(id); return t && structuredClone(t); },
      put: async t => { guard(); tasks.set(t.id, structuredClone(t)); },
      acquire: async (id, o, until) => { guard(); const l = leases.get(id); if (l && l.owner !== o && l.until > Date.now()) return false; leases.set(id, { owner: o, until }); return true; },
      release: async (id, o) => { guard(); if (leases.get(id)?.owner === o) leases.delete(id); },
    };
  };
  return { as, dead, lease: (id: string) => { const l = leases.get(id); return l && l.until > Date.now() ? l : undefined; } };
}
const scene4 = {
  title: 'Handoff',
  head: 'Start a task on one device and finish it on another.',
  html: '<div class="lanes" id="lanes"></div>',
  foot: 'The shared store here is an in-memory stand-in for Firestore. A lease keeps two devices from working on one task at once. When a closed device\'s lease runs out, the other picks the task up from its last checkpoint.',
  async run(e: number) {
    fault.mode = 'none';
    text('fault', 'We close device A in the middle of the task, then open the same task on device B.');
    const remote = sharedRemote(), id = crypto.randomUUID();
    const mk = (owner: string) => {
      const s = sync(idbStore(`stage-${owner}-${crypto.randomUUID()}`), remote.as(owner), owner, { ttl: 3000, poll: 400, lock: (_, fn) => fn() }); // two devices in one page: the page's Web Lock would hold B behind A
      return engine({ store: s.store, lock: s.lock });
    };
    const A = mk('A'), B = mk('B');
    let closed = false, closedAt = 0, opened = 0, logA: Entry[] = [], logB: Entry[] = [], finished = false;
    const dies = () => new Promise<never>(() => {}); // a closed page neither finishes nor reports anything
    const gate = <T extends (...a: any[]) => any>(fn: T): T => ((...a: any[]) => (closed ? dies() : fn(...a))) as T;
    const genA = Object.assign(gate(A.gen), { stream: gate(A.gen.stream) });
    const pause = async () => { await sleep(900); if (closed) await dies(); };
    diags.Handoff = { store: B.store, id, h: B.h };

    const leaseSegs: Seg[] = [];
    lanes([
      { who: 'Device A', segs: () => segsOf(logA, { by: 'stage', running: !closed, until: closedAt || undefined }), note: () => (closed ? 'Closed mid-attempt. Nothing was recorded after that, so the attempt is inferred, not observed.' : 'Working.') },
      { who: 'Device B', segs: () => (opened ? segsOf(logB, { by: 'stage', running: !finished, since: opened }) : []), note: () => {
        if (!opened) return 'Not opened yet.';
        if (!finished) return 'Opened. It takes over when the lease frees up.';
        const quick = segsOf(logB, { by: 'stage', running: false, since: opened }).filter(s => s.kind === 'kept' && (s.end ?? 0) - s.at < 50).map(s => s.label);
        return quick.length ? `Done. ${quick.join(' and ')} came from A's checkpoint, so it took no time.` : 'Done.';
      } },
      { who: 'Lease', segs: () => leaseSegs },
    ], e);
    const poll = setInterval(async () => {
      logA = (await A.store.get(id).catch(() => undefined))?.log ?? logA;
      if (opened) logB = (await B.store.get(id).catch(() => undefined))?.log ?? logB;
      const l = remote.lease(id), last = leaseSegs.at(-1);
      if (last && last.end === undefined && last.label !== l?.owner) last.end = Date.now();
      if (l && (!last || last.end !== undefined)) leaseSegs.push({ at: Date.now(), kind: 'live', label: l.owner, title: `Lease held by ${l.owner}` });
    }, 100);
    actions.closeA = () => { if (!closed) { closed = true; closedAt = Date.now(); remote.dead.add('A'); } };
    actions.openB = () => { if (!opened) { opened = Date.now(); void B.tasks(digest(B.gen, () => sleep(900))).run(id).catch(() => {}); } };
    if (auto) { setTimeout(() => live(e) && actions.closeA?.(), 2600); setTimeout(() => live(e) && actions.openB?.(), 3300); }
    void A.tasks(digest(genA, pause)).run(id, SAMPLE).catch(() => {}); // never settles once A is closed
    for (let i = 0; i < 80 && live(e) && !(await B.store.get(id).then(t => t && NAMES.every(n => t.log.some(x => x.k === 'done' && x.stage === n))).catch(() => false)); i++) await sleep(250);
    finished = true; clearInterval(poll); logB = (await B.store.get(id))?.log ?? logB;
  },
};

/* ---------- 5. the log itself ---------- */
const scene5 = {
  title: 'Log',
  head: 'What Continuum recorded, and how sure it is.',
  html: '<div class="cols"><div><h2>Device health</h2><dl class="kv" id="health"></dl><h2>Failed attempts by class</h2><dl class="kv" id="kinds"></dl></div><div class="log" id="tl"></div></div>',
  foot: '● observed: the log recorded it happening. ○ inferred: an attempt started and never ended, so we conclude the page died. Confidence describes the evidence, not the future, so every assessment expires.',
  async run(e: number) {
    text('fault', 'Read from the logs of the scenes you already ran.');
    const draw = async () => {
      const src = diags.Failover ?? diags.Repeat;
      if (!src) { $('health').innerHTML = '<dt>Nothing yet</dt><dd>Run the other scenes first.</dd>'; $('kinds').innerHTML = ''; $('tl').innerHTML = ''; return; }
      const st = src.h.state();
      $('health').innerHTML = `<dt>Status</dt><dd>${st.status}</dd><dt>Why</dt><dd>${esc(st.why)}</dd><dt>Confidence</dt><dd>${st.confidence}</dd><dt>Expires in</dt><dd>${st.status === 'unknown' ? 'not assessed' : st.expires === Infinity ? 'never' : fmt(Math.max(0, st.expires - Date.now()))}</dd>${st.fingerprint ? `<dt>Fingerprint</dt><dd>${esc(st.fingerprint)}</dd>` : ''}`;
      const kinds = new Map<string, number>();
      for (const d of Object.values(diags)) for (const x of (await d.store.get(d.id))?.log ?? []) if (x.k === 'fail') kinds.set(`${x.kind} on ${x.source}`, (kinds.get(`${x.kind} on ${x.source}`) ?? 0) + 1);
      $('kinds').innerHTML = kinds.size ? [...kinds].map(([k, n]) => `<dt>${k}</dt><dd>${n}</dd>`).join('') : '<dt>None</dt><dd>No failed attempts logged.</dd>';
      let html = '';
      for (const name of ['Failover', 'Offline', 'Handoff']) {
        const d = diags[name]; if (!d) continue;
        const log = (await d.store.get(d.id))?.log ?? [], t0 = log[0]?.at ?? 0;
        const row = (t: string, stage: string, src: string, what: string, basis: string) => `<div class="logline"><span class="t">${t}</span><span>${stage}</span><span class="src">${src}</span><span>${esc(what)}</span><span title="${basis}">${basis === 'observed' ? '●' : '○'}</span></div>`;
        const rows = [
          ...spans(log).map(s => ({ at: s.at, h: row(`+${fmt(s.at - t0)}`, s.stage, s.source, `${s.outcome}${s.kind ? ` (${s.kind})` : ''}${s.ms !== undefined ? `, ${fmt(s.ms)}` : ''}`, s.basis) })),
          ...log.filter(x => x.k === 'wait').map(w => ({ at: w.at, h: row(`+${fmt(w.at - t0)}`, w.stage, '', 'waited for the network', 'observed') })),
        ].sort((x, y) => x.at - y.at).map(x => x.h);
        recoveries(log).forEach(r => rows.push(row('', r.stage, '', `moved from ${r.from} to ${r.to}${r.gapMs !== undefined ? `, ${fmt(r.gapMs)} gap` : ''}`, r.basis)));
        html += `<section><h3>${name}</h3>${rows.join('')}</section>`;
      }
      $('tl').innerHTML = html;
    };
    await draw();
    const t = setInterval(() => (live(e) ? void draw() : clearInterval(t)), 500);
  },
};

/* ---------- 6. results ---------- */
const scene6 = {
  title: 'Results',
  head: 'Same fault, same 20 requests.',
  html: `<table class="res"><thead><tr><th></th><th>Firebase default</th><th>Continuum</th></tr></thead><tbody id="res"></tbody></table>
    <pre class="code"><i>$</i> npm install continuum firebase
<i>const</i> tasks = runner(idbStore(), stages, { route: policy(h), ...observe(h, q) })
<i>await</i> tasks.run('doc-42', text)</pre><p class="repo">github.com/dominionochai/continuum</p>`,
  foot: 'Numbers from the last run of the first scene. Continuum stops sending requests to a device it has just seen fail, for about a minute, so it fails once where stock fails every time.',
  async run() {
    text('fault', lastRun ? `Measured in this page, a moment ago${deviceSimulated ? ', against a simulated device' : ''}.` : 'Nothing measured yet. Run the first scene and come back.');
    const c = (k: 'stock' | 'cont') => lastRun?.[k];
    const rows: [string, (x: Counters) => string][] = [['Requests answered', x => `${x.ok} of 20`], ['Failed device attempts', x => String(x.dev)], ['Hangs', x => String(x.hang)], ['Median time to result', x => fmt(median(x.t))]];
    $('res').innerHTML = rows.map(([k, f]) => `<tr><td>${k}</td><td>${c('stock') ? f(c('stock')!) : 'not run'}</td><td>${c('cont') ? f(c('cont')!) : 'not run'}</td></tr>`).join('');
  },
};

/* ---------- shell ---------- */
const scenes = [scene1, scene2, scene3, scene4, scene5, scene6] as const;
let current = 0;
const syncNet = () => { $('net').textContent = net.forcedOffline ? 'Offline' : 'Online'; $('net').className = net.forcedOffline ? 'off' : ''; };
async function show(i: number) {
  current = ((i % scenes.length) + scenes.length) % scenes.length;
  const e = ++epoch, s = scenes[current];
  actions = {}; fault.mode = 'none'; fault.killed = false; net.forcedOffline = false; syncNet();
  text('head', s.head); text('note', s.foot); text('fault', '');
  $('stage').innerHTML = s.html;
  [...$('nav').children].forEach((b, k) => b.classList.toggle('on', k === current));
  const hints = [['K', 'kill the device', current === 1], ['O', 'go offline or online', current === 2], ['K', 'close device A', current === 3], ['B', 'open device B', current === 3], ['R', 'replay', true], ['\u2190 \u2192', 'scenes', true]] as const;
  $('keys').innerHTML = hints.filter(h => h[2]).map(h => `<span><kbd>${h[0]}</kbd>${h[1]}</span>`).join('');
  await s.run(e);
}
text('banner', /^SIMULATED/.test(banner) ? 'Simulated device and network' : banner); $('banner').title = banner;
$('nav').innerHTML = scenes.map(s => `<button>${s.title}</button>`).join('');
[...$('nav').children].forEach((b, i) => ((b as HTMLElement).onclick = () => void show(i)));
addEventListener('keydown', ev => {
  const k = ev.key.toLowerCase();
  if (/^[1-6]$/.test(k)) void show(+k - 1);
  else if (k === 'arrowright') void show(current + 1);
  else if (k === 'arrowleft') void show(current - 1);
  else if (k === 'r') void show(current);
  else if (k === 'k') (current === 3 ? actions.closeA : actions.kill)?.();
  else if (k === 'o') current === 2 && actions.kill?.();
  else if (k === 'b') actions.openB?.();
});
void show(Math.max(0, Math.min(5, +(qs.get('scene') ?? 1) - 1)));
