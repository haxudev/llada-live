import { useEffect, useRef } from 'react';

// Layered modulated sine curves: each ribbon is filled by individual threads, not an image.
export default function Wave({ active, muted }: { active: boolean; muted: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext('2d')!;
    let frame = 0;
    let last = -100;
    const draw = (time = 0) => {
      if (active && !muted && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        frame = requestAnimationFrame(draw);
      if (time - last < 36) return;
      last = time;
      const { width: w, height: h } = element.getBoundingClientRect();
      if (!w || !h) return;
      const ratio = Math.min(devicePixelRatio, 2);
      if (element.width !== Math.floor(w * ratio) || element.height !== Math.floor(h * ratio)) {
        element.width = w * ratio;
        element.height = h * ratio;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      for (const [offset, color] of [
        [0, '#62e1ca00'],
        [0.13, '#45ddcd'],
        [0.33, '#00b8a6'],
        [0.54, '#079793'],
        [0.75, '#3aaed6'],
        [0.94, '#8bc4ed'],
        [1, '#8bc4ed00'],
      ] as const)
        grad.addColorStop(offset, color);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 0.85;
      const phase = active && !muted ? time * 0.002 : 0;
      for (let family = 0; family < 2; family++)
        for (let j = 0; j < 56; j++) {
          const z = j / 55;
          ctx.globalAlpha = (family ? 0.25 : 0.42) * (0.48 + 0.52 * Math.cos(3 * z - 1.5));
          ctx.beginPath();
          for (let x = 0; x < w + 2; x += 1.6) {
            const u = x / w;
            const v = u - 0.5;
            const envelope = Math.exp(-12 * v * v);
            const amp = (0.22 + 0.77 * envelope) * Math.sin(Math.PI * u) ** 0.8;
            const y = family
              ? 0.66 * Math.sin(14 * v + 2.25 + z * 2.7 - phase * 0.8) +
                0.26 * Math.cos(29 * v - 4 * z + phase)
              : Math.sin(16 * v + 0.28 + z * 2.4 + phase) * (0.48 + 0.45 * Math.sin(2.7 * z + 0.5)) +
                0.24 * Math.cos(29 * v + z * 4 + phase);
            ctx.lineTo(x, h * 0.52 + h * 0.405 * y * amp);
          }
          ctx.stroke();
        }
    };
    const resize = new ResizeObserver(() => {
      last = -100;
      cancelAnimationFrame(frame);
      draw();
    });
    resize.observe(element);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [active, muted]);
  return <canvas aria-hidden className={muted ? 'wave muted' : 'wave'} ref={canvas} />;
}
