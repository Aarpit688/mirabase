import { useEffect, useRef } from "react";
import { onColorSchemeChange } from "./color-scheme.ts";

const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]] as const;
const CELL = 5;

export default function FooterDither() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = ref.current;
    const footer = element?.parentElement;
    const context = element?.getContext("2d");
    if (!element || !footer || !context) return;
    const canvas = element;
    const ctx = context;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let pointer: { x: number; y: number } | undefined;
    let visible = false;
    let frame = 0;
    let last = -Infinity;
    let width = 0;
    let height = 0;

    function syncColor() {
      ctx.fillStyle = getComputedStyle(canvas).color;
      last = -Infinity;
      schedule();
    }

    function render(now: number) {
      frame = 0;
      if (width <= 0 || height <= 0) return;
      if (now - last < 42 && visible && !motion.matches) {
        schedule();
        return;
      }
      last = now;
      const time = motion.matches ? 0 : now / 1000;
      ctx.clearRect(0, 0, width, height);
      for (let y = CELL / 2; y < height; y += CELL) {
        for (let x = CELL / 2; x < width; x += CELL) {
          const u = x / width;
          const v = y / height;
          const flowX = u + 0.09 * Math.sin(v * 7 - time * 0.84);
          const flowY = v + 0.10 * Math.cos(u * 8 + time * 0.59) - time * 0.16;
          const cloud = Math.sin(flowX * 17 + flowY * 5 - time * 1.45)
            + 0.78 * Math.cos(flowY * 13 - flowX * 6 + time * 0.94)
            + 0.29 * Math.sin(flowX * 38 + flowY * 21 - time * 1.08);
          const near = pointer && !motion.matches ? Math.max(0, 1 - Math.hypot(x - pointer.x, y - pointer.y) / 80) ** 1.6 : 0;
          const density = 0.24 + cloud * 0.38 + 0.45 * v ** 3;
          const row = BAYER[Math.floor(y / CELL) % 4] ?? BAYER[0];
          const threshold = ((row[Math.floor(x / CELL) % 4] ?? 0) + 0.5) / 16;
          if (density + near * 0.6 <= threshold) continue;
          ctx.globalAlpha = Math.min(1, 0.14 + v * 0.24 + near * 2.8);
          ctx.fillRect(Math.round(x - 2), Math.round(y - 2), 4, 4);
        }
      }
      if (visible && !motion.matches) schedule();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(render);
    }

    const resize = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const scale = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      syncColor();
    });
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      schedule();
    });
    const stopColorScheme = onColorSchemeChange(syncColor);
    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse") return;
      const { left, top } = canvas.getBoundingClientRect();
      pointer = { x: event.clientX - left, y: event.clientY - top };
      schedule();
    }
    function leave() {
      pointer = undefined;
      schedule();
    }
    resize.observe(footer);
    intersection.observe(footer);
    footer.addEventListener("pointermove", move);
    footer.addEventListener("pointerleave", leave);
    motion.addEventListener("change", schedule);
    return () => {
      resize.disconnect();
      intersection.disconnect();
      stopColorScheme();
      cancelAnimationFrame(frame);
      footer.removeEventListener("pointermove", move);
      footer.removeEventListener("pointerleave", leave);
      motion.removeEventListener("change", schedule);
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" />;
}
