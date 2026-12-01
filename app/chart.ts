/* The trace: two lanes, device above, cloud below. Every attempt is a stroke of light on the lane it ran on,
   and a fallback is the curve that carries the work from one lane to the other. Strokes draw in order, and a
   segment already on screen is never redrawn, so a live run grows instead of flickering. */
export interface Seg {
  src: 'device' | 'cloud';
  state: 'done' | 'fail' | 'running' | 'waiting';
  label: string;
  note?: string;
}

const NS = 'http://www.w3.org/2000/svg';
const Y = { device: 40, cloud: 108 };
const GUTTER = 64, STEP = 0.38;
interface View { segs: Seg[]; width: number; cells: number; nodes: Element[]; layer: Element; busyUntil: number }
const views = new Map<Element, View>();

const el = (tag: string, attrs: Record<string, string | number>, parent: Element, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  if (text) e.textContent = text;
  parent.append(e);
  return e;
};

const same = (a: Seg, b: Seg) => a.src === b.src && a.state === b.state && a.label === b.label && a.note === b.note;

const frame = (svg: Element, cells: number): View => {
  const width = Math.max(svg.clientWidth || 640, 280);
  svg.setAttribute('viewBox', `0 -16 ${width} 184`);
  svg.replaceChildren();
  for (const lane of ['device', 'cloud'] as const) {
    el('rect', { x: GUTTER - 6, y: Y[lane] - 17, width: width - GUTTER + 6, height: 34, rx: 17, class: 'track' }, svg);
    el('text', { x: 0, y: Y[lane] + 4, class: 'lane-name' }, svg, lane);
  }
  return { segs: [], width, cells, nodes: [], layer: el('g', {}, svg), busyUntil: 0 };
};

const segment = (v: View, segs: Seg[], i: number, delay: number | undefined) => {
  const s = segs[i]!, prev = segs[i - 1];
  const cell = (v.width - GUTTER) / v.cells;
  const x0 = GUTTER + i * cell + (prev && prev.src !== s.src ? Math.min(22, cell * 0.22) : 6);
  const x1 = GUTTER + (i + 1) * cell - 14, y = Y[s.src], mid = (x0 + x1) / 2;
  const g = el('g', { class: `seg ${s.src} ${s.state}${delay === undefined ? '' : ' new'}`, style: `--d:${delay ?? 0}s` }, v.layer);
  if (prev) {
    const px = GUTTER + i * cell - 14, py = Y[prev.src], bend = (x0 - px) * 0.7;
    el('path', { d: `M${px} ${py}C${px + bend} ${py} ${x0 - bend} ${y} ${x0} ${y}`, class: py === y ? 'link' : 'link drop', pathLength: 1 }, g);
  }
  const hard = s.state === 'done' || s.state === 'fail';
  el('path', { d: `M${x0} ${y}H${x1}`, class: 'glow', ...(hard ? { pathLength: 1 } : {}) }, g);
  el('path', { d: `M${x0} ${y}H${x1}`, class: 'core', ...(hard ? { pathLength: 1 } : {}) }, g);
  if (s.state === 'done') el('circle', { cx: x1, cy: y, r: 5, class: 'node' }, g);
  if (s.state === 'fail') {
    el('circle', { cx: x1, cy: y, r: 9, class: 'shock' }, g);
    el('path', { d: `M${x1 - 6} ${y - 6}l12 12m0-12l-12 12`, class: 'cross' }, g);
  }
  // On narrow screens neighbouring labels would collide, so every other one moves above the lanes.
  const top = cell < 90 && i % 2 === 1;
  el('text', { x: mid, y: top ? -4 : 143, class: 'stage' }, g, s.label);
  if (s.note) el('text', { x: mid, y: top ? 12 : 160, class: s.state === 'fail' ? 'note bad' : 'note' }, g, s.note);
  return g;
};

export const chart = (svg: Element, segs: Seg[]) => {
  const cells = Math.max(Number(svg.getAttribute('data-cells')) || 3, segs.length);
  let v = views.get(svg);
  if (!v || !segs.length || v.cells !== cells) {
    const busy = segs.length ? v?.busyUntil : 0, shown = segs.length ? v?.segs ?? [] : [];
    v = frame(svg, cells);
    v.busyUntil = busy ?? 0;
    v.segs = shown;
    views.set(svg, v);
  }
  const now = Date.now() / 1000;
  segs.forEach((s, i) => {
    const old = v.segs[i], node = v.nodes[i];
    if (node && old && same(old, s)) return;
    // Something already on screen that only moved (new layout) or changed state in place is not drawn again.
    const seen = !!old && old.src === s.src && old.label === s.label && (!node || old.state !== 'running');
    let delay: number | undefined;
    if (!seen) {
      const start = Math.max(now, v.busyUntil);
      delay = +(start - now).toFixed(2);
      v.busyUntil = start + STEP;
    }
    const g = segment(v, segs, i, delay);
    if (node) node.replaceWith(g);
    v.nodes[i] = g;
  });
  v.nodes.splice(segs.length).forEach(n => n.remove());
  v.segs = segs;
};

export const redraw = () => views.forEach((v, svg) => {
  const next = frame(svg, v.cells);
  next.segs = v.segs;
  v.segs.forEach((_, i) => (next.nodes[i] = segment(next, v.segs, i, undefined)));
  views.set(svg, next);
});
