/* One chart has two lanes, device and cloud. Each attempt is a bar on the lane it ran on, so a fallback
   reads as the work dropping from one lane to the other. Drawn at the element's real width, so text never shrinks. */
export interface Seg {
  src: 'device' | 'cloud';
  state: 'done' | 'fail' | 'running' | 'waiting';
  label: string;
  note?: string;
}

const NS = 'http://www.w3.org/2000/svg';
const Y = { device: 24, cloud: 60 };
const GUTTER = 56;
const drawn = new Map<Element, Seg[]>();

const el = (tag: string, attrs: Record<string, string | number>, parent: Element, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  if (text) e.textContent = text;
  parent.append(e);
  return e;
};

const same = (a: Seg | undefined, b: Seg) => !!a && a.src === b.src && a.state === b.state && a.label === b.label;

const paint = (svg: Element, segs: Seg[], before: Seg[]) => {
  const width = Math.max(svg.clientWidth || 640, 280);
  svg.setAttribute('viewBox', `0 0 ${width} 112`);
  svg.replaceChildren();
  for (const lane of ['device', 'cloud'] as const) {
    el('line', { x1: GUTTER, x2: width, y1: Y[lane], y2: Y[lane], class: 'lane' }, svg);
    el('text', { x: 0, y: Y[lane] + 4, class: 'lane-name' }, svg, lane);
  }
  const cell = (width - GUTTER) / Math.max(3, segs.length);
  let prev: { x: number; y: number } | undefined;
  segs.forEach((s, i) => {
    const x0 = GUTTER + i * cell + 8, x1 = GUTTER + (i + 1) * cell - 10, y = Y[s.src], mid = (x0 + x1) / 2;
    const g = el('g', { class: same(before[i], s) ? 'seg' : 'seg new' }, svg);
    if (prev) el('line', { x1: prev.x, y1: prev.y, x2: x0, y2: y, class: 'link' }, g);
    el('line', { x1: x0, x2: x1, y1: y, y2: y, class: `bar ${s.src} ${s.state}` }, g);
    if (s.state === 'fail') el('path', { d: `M${x1 - 6} ${y - 6}l12 12m0-12l-12 12`, class: 'cross' }, g);
    el('text', { x: mid, y: 90, class: 'stage' }, g, s.label);
    if (s.note) el('text', { x: mid, y: 106, class: s.state === 'fail' ? 'note fail' : 'note' }, g, s.note);
    prev = { x: x1, y };
  });
};

export const chart = (svg: Element, segs: Seg[]) => {
  const before = drawn.get(svg) ?? [];
  if (before.length === segs.length && segs.every((s, i) => same(before[i], s) && before[i]!.note === s.note)) return;
  drawn.set(svg, segs);
  paint(svg, segs, before);
};

export const redraw = () => drawn.forEach((segs, svg) => paint(svg, segs, segs));
