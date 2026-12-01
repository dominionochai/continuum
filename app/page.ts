// A named import: package.json says "sideEffects": false, so a bare import would be dropped from the build.
import { run } from './main.js';
import { redraw } from './chart.js';

const $ = (id: string) => document.getElementById(id)!;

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

addEventListener('resize', redraw);

/* Open on a finished comparison, so the difference is visible before any click. */
const device = $('device') as HTMLSelectElement;
if (!device.disabled) {
  device.value = 'throw';
  device.dispatchEvent(new Event('change'));
  void run();
}
