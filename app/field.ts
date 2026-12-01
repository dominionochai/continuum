/* The backdrop is the product in motion: strands of work running on the device (sand) that step down to the
   cloud (amber). Where the pointer is, the device "fails": nearby strands step down right there, on a
   critically damped spring, and carry on. */
const SAND = '237,201,175', AMBER = '242,169,59';

export const field = (canvas: HTMLCanvasElement) => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let w = 0, h = 0, pointer: { x: number; y: number } | undefined, last = 0;
  let strands: { y: number; drop: number; home: number; x: number; v: number; speed: number; phase: number }[] = [];

  const size = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = innerWidth; h = innerHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = w < 700 ? 14 : 26;
    strands = Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1), home = w * (0.5 + 0.26 * Math.sin(t * 5.2) + 0.12 * t);
      return { y: h * (0.04 + t * 0.7), drop: h * (0.16 + 0.06 * Math.sin(i * 1.7)), home, x: home, v: 0, speed: 0.05 + ((i * 37) % 11) / 190, phase: ((i * 53) % 100) / 100 };
    });
  };

  const draw = (time: number) => {
    const dt = Math.min((time - last) / 1000 || 0.016, 0.033);
    last = time;
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    for (const s of strands) {
      const near = pointer && Math.abs(pointer.y - (s.y + s.drop / 2)) < s.drop ? pointer.x : undefined;
      const k = 70; // response ≈ 0.75s, damping ratio 1
      s.v += (k * ((near ?? s.home) - s.x) - 2 * Math.sqrt(k) * s.v) * dt;
      s.x += s.v * dt;
      const a = s.x - 90, b = s.x + 90;
      const path = new Path2D();
      path.moveTo(-20, s.y);
      path.lineTo(a, s.y);
      path.bezierCurveTo(s.x, s.y, s.x, s.y + s.drop, b, s.y + s.drop);
      path.lineTo(w + 20, s.y + s.drop);
      const paint = (alpha: number) => {
        const g = ctx.createLinearGradient(a, 0, b, 0);
        g.addColorStop(0, `rgba(${SAND},${alpha})`);
        g.addColorStop(1, `rgba(${AMBER},${alpha})`);
        return g;
      };
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = paint(near === undefined ? 0.13 : 0.3);
      ctx.stroke(path);
      const length = w + s.drop + 400;
      const at = ((still.matches ? s.phase : s.phase + (time / 1000) * s.speed) % 1) * length;
      ctx.setLineDash([70, length]);
      ctx.lineDashOffset = -at + 70;
      ctx.lineWidth = 7; ctx.strokeStyle = paint(0.14); ctx.stroke(path);
      ctx.lineWidth = 2; ctx.strokeStyle = paint(0.85); ctx.stroke(path);
    }
  };

  let frame = 0;
  const loop = (time: number) => { draw(time); if (!still.matches) frame = requestAnimationFrame(loop); };
  const start = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(loop); };
  size(); start();
  addEventListener('resize', () => { size(); start(); });
  addEventListener('pointermove', e => { if (!still.matches) pointer = { x: e.clientX, y: e.clientY }; }, { passive: true });
  for (const type of ['pointercancel', 'blur']) addEventListener(type, () => (pointer = undefined));
  addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') pointer = undefined; });
  document.documentElement.addEventListener('pointerleave', () => (pointer = undefined));
  still.addEventListener('change', start);
};
