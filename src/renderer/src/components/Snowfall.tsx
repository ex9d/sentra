import { useEffect, useRef } from "react";

interface Snowflake {
  x: number;
  y: number;
  depth: number;
  radius: number;
  speed: number;
  sway: number;
  phase: number;
  spin: number;
  spinSpeed: number;
  alpha: number;
}

const MAX_FLAKES = 130;

/**
 * Ambient snowfall rendered on a single canvas.
 *
 * Pointer-events are off, the canvas is aria-hidden, the animation pauses
 * while the window is hidden, and `prefers-reduced-motion` disables it
 * entirely. Flakes are sorted into three depth bands so the fall reads as
 * parallax instead of a flat curtain.
 */
export function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    if (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let width = window.innerWidth;
    let height = window.innerHeight;
    let flakes: Snowflake[] = [];
    let frame = 0;
    let last = performance.now();
    let paused = document.hidden;
    let isLightTheme = document.documentElement.dataset.theme === "light";

    const createFlake = (initial = false): Snowflake => {
      const depth = 0.3 + Math.random() * 0.7;
      return {
        x: Math.random() * width,
        y: initial ? Math.random() * height : -20 - Math.random() * 60,
        depth,
        radius: 0.7 + depth * 2.4,
        speed: 16 + depth * 46,
        sway: 6 + Math.random() * 22,
        phase: Math.random() * Math.PI * 2,
        spin: Math.random() * Math.PI * 2,
        spinSpeed: (Math.random() - 0.5) * 0.8,
        alpha: 0.25 + depth * 0.45,
      };
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      isLightTheme = document.documentElement.dataset.theme === "light";
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = Math.min(
        MAX_FLAKES,
        Math.max(40, Math.round((width * height) / 16000)),
      );
      flakes = Array.from({ length: target }, () => createFlake(true));
    };

    const drawFlake = (flake: Snowflake, time: number) => {
      const cx = flake.x + Math.sin(time * 0.0006 + flake.phase) * flake.sway;
      const cy = flake.y;
      const tint = isLightTheme ? "96, 132, 168" : "226, 240, 255";

      context.globalAlpha = flake.alpha;
      if (flake.radius <= 1.7) {
        context.fillStyle = `rgba(${tint}, 0.95)`;
        context.beginPath();
        context.arc(cx, cy, flake.radius, 0, Math.PI * 2);
        context.fill();
        return;
      }

      context.save();
      context.translate(cx, cy);
      context.rotate(flake.spin + time * 0.0004 * flake.spinSpeed);
      context.strokeStyle = `rgba(${tint}, 0.9)`;
      context.lineWidth = Math.max(0.7, flake.radius * 0.22);
      context.lineCap = "round";
      for (let arm = 0; arm < 6; arm += 1) {
        context.rotate(Math.PI / 3);
        context.beginPath();
        context.moveTo(0, 0);
        context.lineTo(0, flake.radius * 1.7);
        context.stroke();
        context.beginPath();
        context.moveTo(0, flake.radius * 0.9);
        context.lineTo(flake.radius * 0.45, flake.radius * 1.25);
        context.moveTo(0, flake.radius * 0.9);
        context.lineTo(-flake.radius * 0.45, flake.radius * 1.25);
        context.stroke();
      }
      context.restore();
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (paused) {
        last = now;
        return;
      }
      const delta = Math.min((now - last) / 1000, 0.05);
      last = now;

      context.clearRect(0, 0, width, height);
      const wind = Math.sin(now * 0.0003) * 14 + 6;

      for (const flake of flakes) {
        flake.y += flake.speed * delta;
        flake.x += wind * delta * flake.depth;
        if (flake.y - 12 > height) {
          Object.assign(flake, createFlake());
        }
        if (flake.x < -30) flake.x = width + 30;
        if (flake.x > width + 30) flake.x = -30;
        drawFlake(flake, now);
      }
      context.globalAlpha = 1;
    };

    const handleVisibility = () => {
      paused = document.hidden;
      last = performance.now();
    };

    resize();
    frame = requestAnimationFrame(tick);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", handleVisibility);
      context.clearRect(0, 0, width, height);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[9998] h-full w-full select-none"
    />
  );
}
