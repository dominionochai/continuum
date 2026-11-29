import { spans, type Entry } from '../src/index.js';

export type Kind = 'kept' | 'lost' | 'wait' | 'inferred' | 'live';
export interface Seg { at: number; end?: number; kind: Kind; label?: string; title?: string }

/**
 * Attempt log to segments, so the picture can only show what Continuum recorded. A start with no end is `live`
 * while the task runs, and `inferred` (the page died) once it is not, ending where the next attempt began or at `until`,
 * the last moment we heard from it. A wait lasts until the next attempt starts.
 */
export function segsOf(log: Entry[], { by = 'source', running = true, since = 0, until }: { by?: 'stage' | 'source'; running?: boolean; since?: number; until?: number } = {}): Seg[] {
  const sp = spans(log), out: Seg[] = [];
  sp.forEach((s, i) => {
    const next = sp[i + 1], last = running && !next;
    out.push({
      at: s.at, end: s.ms !== undefined ? s.at + s.ms : last ? undefined : next?.at ?? until ?? Date.now(),
      kind: s.outcome === 'done' ? 'kept' : s.outcome === 'fail' ? 'lost' : last ? 'live' : 'inferred',
      label: by === 'stage' ? s.stage : s.source,
      title: `${s.stage} on ${s.source}: ${s.outcome}${s.kind ? ` (${s.kind})` : ''}${s.basis === 'inferred' ? ', inferred' : ''}`,
    });
  });
  log.forEach((e, i) => {
    if (e.k !== 'wait') return;
    out.push({ at: e.at, end: log.slice(i + 1).find(x => x.k === 'start')?.at, kind: 'wait', label: 'waiting for the network', title: `${e.stage}: waiting for the network` });
  });
  return out.filter(s => s.at >= since).sort((a, b) => a.at - b.at);
}
