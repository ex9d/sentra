import { useLayoutEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { z } from "zod";
import { Button } from "@renderer/components/UI/buttons/Button";
import { macroCommand } from "./api";
import { Help } from "./controls";
import type { BssProfile } from "./types";

export interface ScriptTracePoint {
  timeMs: number;
  x: number;
  y: number;
  yaw: number;
}

const traceSchema = z
  .array(
    z.object({
      timeMs: z.number().min(0).max(3660000),
      x: z.number().min(-1e9).max(1e9),
      y: z.number().min(-1e9).max(1e9),
      yaw: z.number().int().min(0).max(7),
    }),
  )
  .min(1)
  .max(100001);
const previewSchema = z.object({
  name: z.string().max(2000),
  durationMs: z.number().min(0).max(3660000),
  finalYaw: z.number().int().min(0).max(7),
  metadata: z.object({
    name: z.string().max(2000),
    width: z.number(),
    length: z.number(),
    repetitions: z.number().int().min(1),
    alignment: z.number(),
    driftCompensation: z.boolean().nullable().optional(),
  }),
  warnings: z.array(z.string().max(4000)).max(100),
  trace: traceSchema,
  interrupted: z.boolean(),
});

export function scriptPreviewSettings(profile: BssProfile) {
  return {
    speedStudsPerSecond: profile.movement?.speedStudsPerSecond ?? 32,
    keyDelayMs: profile.movement?.keyDelayMs ?? 50,
    width: profile.patternWidth ?? 1,
    length: profile.patternLength ?? 1,
    repetitions: profile.patternRepetitions ?? 1,
    alignment: profile.scriptAlignment ?? 0,
    iteration: 1,
    startYaw: profile.scriptStartYaw ?? 0,
    highAlignment: profile.scriptHighAlignment ?? false,
    cameraTaps: profile.scriptCameraTaps ?? true,
    interruptAfterMs: profile.gatherSeconds * 1000,
  };
}

export function scriptTraceGeometry(trace: ScriptTracePoint[]) {
  const parsed = traceSchema.safeParse(trace);
  if (!parsed.success)
    throw new Error("The pattern preview returned invalid path data.");
  for (let index = 1; index < parsed.data.length; index++)
    if (parsed.data[index].timeMs < parsed.data[index - 1].timeMs)
      throw new Error("The pattern preview returned an out-of-order path.");
  const original = parsed.data;
  const count = Math.min(1500, original.length);
  // Sampling preserves native points and both endpoints while bounding SVG
  // work independently of the compiler's larger trace budget.
  const points =
    count === original.length
      ? original
      : Array.from(
          { length: count },
          (_, index) =>
            original[Math.round((index * (original.length - 1)) / (count - 1))],
        );
  // Retain the full native extent even when a sampled point omits a turn.
  let minX = 0,
    maxX = 0,
    minY = 0,
    maxY = 0;
  for (const point of original) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const scale = 208 / Math.max(1, maxX - minX, maxY - minY);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const project = (point: { x: number; y: number }) => ({
    x: Number((128 + (point.x - centerX) * scale).toFixed(3)),
    y: Number((128 + (point.y - centerY) * scale).toFixed(3)),
  });
  return {
    points,
    svgPoints: points
      .map((point) => {
        const display = project(point);
        return `${display.x},${display.y}`;
      })
      .join(" "),
    origin: project({ x: 0, y: 0 }),
    end: project(points[points.length - 1]),
    simplified: original.length > points.length,
  };
}

type CompiledPreview = z.infer<typeof previewSchema>;
type Geometry = ReturnType<typeof scriptTraceGeometry>;

export default function ScriptPatternPreview({
  profile,
  disabled = false,
}: {
  profile: BssProfile;
  disabled?: boolean;
}) {
  const source = profile.scriptPattern?.source ?? "";
  const settings = JSON.stringify(scriptPreviewSettings(profile));
  const generation = useRef(0);
  const [refresh, setRefresh] = useState(0);
  const [preview, setPreview] = useState<{
    result: CompiledPreview;
    geometry: Geometry;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => {
    const attempt = ++generation.current;
    setPreview(null);
    setError("");
    setBusy(false);
    if (disabled || !source.trim()) return;
    if (new Blob([source]).size > 256 * 1024) {
      setError("Keep script patterns at 256 KiB or smaller.");
      return;
    }
    setBusy(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const value = await macroCommand<unknown>({
            action: "previewPattern",
            program: { source, settings: JSON.parse(settings) },
          });
          if (generation.current !== attempt) return;
          const parsed = previewSchema.safeParse(value);
          if (!parsed.success)
            throw new Error("The pattern preview returned invalid path data.");
          setPreview({
            result: parsed.data,
            geometry: scriptTraceGeometry(parsed.data.trace),
          });
        } catch (failure) {
          if (generation.current === attempt)
            setError(
              (failure instanceof Error
                ? failure.message
                : String(failure)
              ).slice(0, 4000),
            );
        } finally {
          if (generation.current === attempt) setBusy(false);
        }
      })();
    }, 200);
    return () => {
      window.clearTimeout(timer);
      generation.current += 1;
    };
    // Profile identity also scopes requests across account changes whose
    // source/settings happen to be identical. Source/settings catch edits.
  }, [profile, source, settings, disabled, refresh]);

  const origin = preview?.geometry.origin ?? { x: 128, y: 128 };
  const moving = preview?.geometry.points.some(
    (point) => point.x !== 0 || point.y !== 0,
  );
  return (
    <section
      aria-label="Script pattern preview"
      className="w-full min-w-0 max-w-60 space-y-1.5 self-start"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">Script path</p>
          <p className="mt-0.5 truncate text-2xs text-[var(--color-text-muted)]">
            {preview?.result.name ||
              profile.scriptPattern?.name ||
              "Choose a script pattern"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Help label="script path">
            Estimated movement relative to Start, not your live position.
          </Help>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            aria-label="Refresh script preview"
            title="Refresh script preview"
            disabled={disabled || busy || !source.trim()}
            onClick={() => setRefresh((current) => current + 1)}
          >
            <RefreshCw size={15} />
          </Button>
        </div>
      </div>
      <div className="aspect-square w-full max-w-40 overflow-hidden rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-app-bg)]">
        <svg
          viewBox="0 0 256 256"
          className="h-full w-full"
          role="img"
          aria-label="Estimated script path"
        >
          <rect
            x="16"
            y="16"
            width="224"
            height="224"
            rx="13"
            fill="none"
            stroke="var(--color-border)"
          />
          {[50, 76, 102, 128, 154, 180, 206].map((coordinate) => (
            <g
              key={coordinate}
              stroke="var(--color-border)"
              strokeWidth="0.6"
              opacity="0.65"
            >
              <line x1={coordinate} y1="20" x2={coordinate} y2="236" />
              <line x1="20" y1={coordinate} x2="236" y2={coordinate} />
            </g>
          ))}
          <path
            d={`M${origin.x} 24V232M24 ${origin.y}H232`}
            fill="none"
            stroke="var(--color-text-muted)"
            strokeDasharray="3 5"
            opacity="0.35"
          />
          {preview && (
            <>
              <polyline
                data-testid="script-pattern-trace"
                points={preview.geometry.svgPoints}
                fill="none"
                stroke="var(--accent-color)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle
                cx={preview.geometry.end.x}
                cy={preview.geometry.end.y}
                r="3.5"
                fill="var(--accent-color)"
              />
            </>
          )}
          <circle
            cx={origin.x}
            cy={origin.y}
            r="7"
            fill="var(--color-surface)"
          />
          <circle
            data-testid="script-pattern-origin"
            cx={origin.x}
            cy={origin.y}
            r="3.5"
            fill="var(--color-text-primary)"
          />
          <text
            x={origin.x + (origin.x > 200 ? -10 : 10)}
            y={origin.y + (origin.y > 216 ? -12 : 16)}
            textAnchor={origin.x > 200 ? "end" : "start"}
            fontSize="13"
            fill="var(--color-text-secondary)"
          >
            Start
          </text>
        </svg>
      </div>
      {busy && (
        <p role="status" className="text-xs text-[var(--color-text-muted)]">
          Updating preview…
        </p>
      )}
      {!busy && !preview && !error && (
        <p className="text-xs text-[var(--color-text-muted)]">
          {disabled ? "Preview paused." : "Choose a script pattern."}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {preview && (
        <>
          <div className="flex flex-wrap justify-between gap-2 text-2xs text-[var(--color-text-muted)]">
            <span>{moving ? "Movement preview" : "Stationary"}</span>
            <span className="tabular-nums">
              {Number((preview.result.durationMs / 1000).toFixed(3))}s ·{" "}
              {preview.result.finalYaw * 45}°
            </span>
          </div>
          {preview.result.interrupted && (
            <p className="text-xs text-amber-500">
              Stop reached · cleanup included
            </p>
          )}
          {(preview.geometry.simplified ||
            preview.result.warnings.length > 0) && (
            <details className="rounded-[var(--control-radius)] border border-[var(--color-border)] px-2.5 py-2 text-2xs text-[var(--color-text-muted)]">
              <summary className="cursor-pointer text-amber-500">
                Compatibility notes
                {preview.result.warnings.length
                  ? ` (${preview.result.warnings.length})`
                  : ""}
              </summary>
              {preview.geometry.simplified && (
                <p className="mt-2">Display simplified to 1,500 points.</p>
              )}
              <ul
                aria-label="Script compatibility notes"
                className="mt-2 space-y-2 text-2xs text-[var(--color-text-muted)]"
              >
                {preview.result.warnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
