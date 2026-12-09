import { useEffect, useRef } from "react";
import { applyWinterThemeState } from "../shared/winterSeason";
import { useWinterSeason } from "../shared/useWinterSeason";

interface Flake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  sway: number;
  swaySpeed: number;
  phase: number;
  alpha: number;
}

const FRAME_INTERVAL_MS = 1000 / 30;
const MAX_FLAKES = 90;
const PIXELS_PER_FLAKE = 17000;
const MAX_PIXEL_RATIO = 1.5;

function flakeCount(width: number, height: number) {
  return Math.max(24, Math.min(MAX_FLAKES, Math.round((width * height) / PIXELS_PER_FLAKE)));
}

function makeFlake(width: number, height: number, anywhere: boolean): Flake {
  // Smaller flakes are "further away": slower, fainter, less sway.
  const depth = Math.random();
  return {
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -6 - Math.random() * 40,
    radius: 0.7 + depth * 1.9,
    speed: 12 + depth * 30,
    sway: 6 + depth * 18,
    swaySpeed: 0.25 + Math.random() * 0.55,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.28 + depth * 0.5
  };
}

function readSnowRgb(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--winter-snow-rgb").trim();
  return /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(value) ? value : "255, 255, 255";
}

/**
 * One fixed, click-through canvas. Drawing is capped at 30 fps, stops while the
 * window is hidden and never touches React state after mount.
 */
function WinterSnow() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let frame = 0;
    let lastDraw = 0;
    let lastStep = 0;
    let snowRgb = readSnowRgb();

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const target = flakeCount(width, height);
      if (flakes.length > target) flakes = flakes.slice(0, target);
      while (flakes.length < target) flakes.push(makeFlake(width, height, true));
    };

    const draw = (time: number) => {
      frame = window.requestAnimationFrame(draw);
      if (time - lastDraw < FRAME_INTERVAL_MS) return;
      // Clamp the step so a stalled frame does not teleport flakes.
      const step = Math.min(0.1, lastStep ? (time - lastStep) / 1000 : FRAME_INTERVAL_MS / 1000);
      lastDraw = time;
      lastStep = time;
      context.clearRect(0, 0, width, height);
      context.fillStyle = `rgb(${snowRgb})`;
      for (let index = 0; index < flakes.length; index += 1) {
        const flake = flakes[index];
        flake.y += flake.speed * step;
        flake.phase += flake.swaySpeed * step;
        if (flake.y - flake.radius > height) {
          flakes[index] = makeFlake(width, height, false);
          continue;
        }
        const x = flake.x + Math.sin(flake.phase) * flake.sway;
        context.globalAlpha = flake.alpha;
        context.beginPath();
        context.arc(x, flake.y, flake.radius, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
    };

    const start = () => {
      if (frame || document.visibilityState !== "visible") return;
      lastDraw = 0;
      lastStep = 0;
      frame = window.requestAnimationFrame(draw);
    };
    const stop = () => {
      if (!frame) return;
      window.cancelAnimationFrame(frame);
      frame = 0;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
    const themeObserver = new MutationObserver(() => { snowRgb = readSnowRgb(); });

    resize();
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-season"] });
    return () => {
      stop();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      themeObserver.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="winter-snow" aria-hidden="true" />;
}

/** Applies the seasonal winter look to the document and renders snowfall when enabled. */
export function WinterSeason() {
  const { state } = useWinterSeason();

  useEffect(() => {
    applyWinterThemeState(state);
    return () => applyWinterThemeState({ ...state, active: false, snow: false });
  }, [state]);

  return state.snow ? <WinterSnow /> : null;
}
