/**
 * Small dependency-free confetti burst on a temporary full-screen canvas (§15.2: confetti on a
 * first blood by your own team). Skipped for users who prefer reduced motion.
 */
export function confetti(durationMs = 1800): void {
  if (
    typeof window === 'undefined' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    pointerEvents: 'none',
    zIndex: '100',
  });
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  const colors = ['#22c55e', '#3987e5', '#eda100', '#e87ba4', '#9085e9'];
  const parts = Array.from({ length: 120 }, () => ({
    x: canvas.width / 2,
    y: canvas.height / 3,
    vx: (Math.random() - 0.5) * 12,
    vy: Math.random() * -12 - 4,
    size: 4 + Math.random() * 5,
    color: colors[Math.floor(Math.random() * colors.length)]!,
    spin: Math.random() * Math.PI,
  }));
  const start = performance.now();
  const frame = (now: number) => {
    const t = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of parts) {
      p.vy += 0.35;
      p.x += p.vx;
      p.y += p.vy;
      p.spin += 0.2;
      ctx.globalAlpha = Math.max(0, 1 - t / durationMs);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size * Math.abs(Math.cos(p.spin)));
    }
    if (t < durationMs) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}
