import { expect, it } from 'vitest';
import type { Entry } from '../src/index.js';
import { segsOf } from '../demo/segs.js';

const e = (k: string, stage: string, source: string, at: number, extra: object = {}) => ({ k, stage, source, at, ...extra }) as Entry;

it('a finished attempt is kept, a failed one is lost, both with their true duration', () => {
  const log = [e('start', 'x', 'device', 100), e('fail', 'x', 'device', 130, { err: 'boom', kind: 'inference' }), e('start', 'x', 'cloud', 135), e('done', 'x', 'cloud', 400, { out: 1 })];
  expect(segsOf(log, { running: false })).toMatchObject([
    { kind: 'lost', at: 100, end: 130, label: 'device' },
    { kind: 'kept', at: 135, end: 400, label: 'cloud' },
  ]);
});

it('an attempt with no end is live while the task runs, and inferred once it has stopped: the page died', () => {
  const log = [e('start', 'x', 'device', 100)];
  expect(segsOf(log, { running: true })[0]).toMatchObject({ kind: 'live', end: undefined });
  expect(segsOf(log, { running: false })[0]).toMatchObject({ kind: 'inferred' });
});

it('an attempt that never ended, followed by a resumed one, is inferred and ends where the next began', () => {
  const log = [e('start', 'x', 'device', 100), e('start', 'x', 'cloud', 500), e('done', 'x', 'cloud', 520, { out: 1 })];
  expect(segsOf(log, { running: true })).toMatchObject([{ kind: 'inferred', at: 100, end: 500 }, { kind: 'kept', at: 500, end: 520 }]);
});

it('a wait lasts until the next attempt starts, and stays open while still waiting', () => {
  const log = [e('wait', 'polish', 'cloud', 200), e('start', 'polish', 'cloud', 900)];
  expect(segsOf(log)[0]).toMatchObject({ kind: 'wait', at: 200, end: 900, label: 'waiting for the network' });
  expect(segsOf([e('wait', 'polish', 'cloud', 200)])[0]).toMatchObject({ kind: 'wait', end: undefined });
});

it('labels by stage when asked, and drops what happened before `since`', () => {
  const log = [e('start', 'a', 'device', 100), e('done', 'a', 'device', 150, { out: 1 }), e('start', 'b', 'cloud', 300), e('done', 'b', 'cloud', 350, { out: 1 })];
  expect(segsOf(log, { by: 'stage', running: false, since: 200 }).map(s => s.label)).toEqual(['b']);
});

it('an attempt that never ended stops at the last moment we heard from it, not at "now"', () => {
  expect(segsOf([e('start', 'x', 'device', 100)], { running: false, until: 700 })[0]).toMatchObject({ kind: 'inferred', end: 700 });
});
