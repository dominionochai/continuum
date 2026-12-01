// A named import: package.json says "sideEffects": false, so a bare import would be dropped from the build.
import { parked, run } from './main.js';
import { chart, redraw } from './chart.js';
import { field } from './field.js';

const $ = (id: string) => document.getElementById(id)!;
document.documentElement.classList.add('js');
field($('field') as HTMLCanvasElement);

/* Each fault menu becomes a glass segmented control. The select stays the source of truth. A press moves the
   thumb at once, a drag carries it, and letting go runs the scenario. */
document.querySelectorAll<HTMLElement>('.fault').forEach(box => {
  const select = box.querySelector('select')!;
  const group = document.createElement('div');
  group.className = 'segmented';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', select.dataset.label!);
  const thumb = group.appendChild(document.createElement('i'));
  const options = [...select.options].map(o => {
    const b = group.appendChild(document.createElement('button'));
    b.type = 'button';
    b.textContent = o.dataset.short ?? o.text;
    b.title = o.text;
    b.setAttribute('role', 'radio');
    b.disabled = select.disabled;
    return b;
  });
  const place = () => {
    const b = options[select.selectedIndex]!;
    thumb.style.width = `${b.offsetWidth}px`;
    thumb.style.height = `${b.offsetHeight}px`;
    thumb.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
    options.forEach(o => { o.setAttribute('aria-checked', String(o === b)); o.tabIndex = o === b ? 0 : -1; });
  };
  const pick = (i: number) => {
    if (i < 0 || i === select.selectedIndex) return false;
    select.selectedIndex = i;
    select.dispatchEvent(new Event('change'));
    place();
    return true;
  };
  const under = (e: PointerEvent) => options.indexOf((document.elementFromPoint(e.clientX, e.clientY) as HTMLElement)?.closest('button') as HTMLButtonElement);
  let from: number | undefined;
  group.addEventListener('pointerdown', e => {
    if (select.disabled || e.button) return;
    from = select.selectedIndex;
    group.setPointerCapture(e.pointerId);
    pick(under(e));
  });
  group.addEventListener('pointermove', e => { if (from !== undefined) pick(under(e)); });
  group.addEventListener('pointerup', () => { if (from !== undefined && from !== select.selectedIndex) react(); from = undefined; });
  group.addEventListener('pointercancel', () => (from = undefined));
  group.addEventListener('keydown', e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || select.disabled) return;
    e.preventDefault();
    const i = (select.selectedIndex + step + options.length) % options.length;
    if (pick(i)) { options[i]!.focus(); react(); }
  });
  /* A new fault starts a new run, except when the cloud comes back for a task that is waiting or resumable:
     that one has to be seen finishing. */
  const react = () => {
    if (select.id === 'cloud' && select.value === 'ok' && (parked || !$('resume').hidden)) return;
    void run();
  };
  select.hidden = true;
  box.append(group);
  new ResizeObserver(place).observe(group);
  select.addEventListener('change', place);
});

document.querySelectorAll<HTMLButtonElement>('button[data-copy]').forEach(button => button.addEventListener('click', async () => {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText($(button.dataset.copy!).textContent ?? '');
    button.textContent = 'Copied';
  } catch {
    getSelection()?.selectAllChildren($(button.dataset.copy!));
    button.textContent = 'Selected';
  }
  setTimeout(() => { button.textContent = label; }, 1500);
}));

/* Glass catches the light where the pointer is. */
document.querySelectorAll<HTMLElement>('.glass').forEach(g => g.addEventListener('pointermove', e => {
  const r = g.getBoundingClientRect();
  g.style.setProperty('--mx', `${e.clientX - r.left}px`);
  g.style.setProperty('--my', `${e.clientY - r.top}px`);
}, { passive: true }));

/* Sections spring into place as they arrive. The behaviour diagrams only run while visible. */
const seen = new IntersectionObserver(entries => entries.forEach(en => {
  if (en.isIntersecting) en.target.classList.add('in');
  en.target.classList.toggle('live', en.isIntersecting);
}), { threshold: 0.05 });
document.querySelectorAll('.rise').forEach(e => seen.observe(e));

let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; redraw(); } });

/* Open on a live comparison, so the difference is visible before any click. */
const device = $('device') as HTMLSelectElement;
chart($('s-stock'), []);
chart($('s-cont'), []);
if (!device.disabled) {
  device.value = 'die-midstream';
  device.dispatchEvent(new Event('change'));
  void run();
}
