import { useId, useState } from "react";
import {
  ArrowDownLeft,
  ArrowDownRight,
  ArrowUpLeft,
  ArrowUpRight,
  FlipHorizontal2,
  RotateCw,
} from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { Field, inputClass } from "./controls";
import {
  isPineTreeReturn,
  useSentraRoutePreview,
  type NavigationRouteContext,
} from "./routePreview";
import {
  FIELD_OFFSET_STUDS,
  GATHER_FIELD_POSITIONS,
  type BssProfile,
} from "./types";

export function TravelEtaBadge({
  field,
  navigation,
}: {
  field: string;
  navigation?: NavigationRouteContext;
}) {
  const { route } = useSentraRoutePreview("field", field, navigation);
  if (!navigation?.enabled || !route) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2.5 py-1.5 text-2xs text-[var(--color-text-muted)]">
      <span className="truncate font-mono text-3xs text-[var(--color-text-primary)]">
        {route.file}
      </span>
      <span className="shrink-0 tabular-nums">
        ~{route.estimatedSeconds}s ({navigation.moveMethod}) · Walk ~
        {route.walkSeconds}s / Cannon ~{route.cannonSeconds}s
      </span>
    </div>
  );
}

export type PreviewPoint = { x: number; y: number };
const dimension = (value: number | undefined) =>
  Number.isFinite(value) ? Math.min(10, Math.max(0.25, value!)) : 1;

// Coordinates describe the configured path around its starting anchor, not an
// observed world position. Keep the closed geometry aligned with macro_bss.rs.
export function previewPath(profile: BssProfile): PreviewPoint[] {
  const width = dimension(profile.patternWidth);
  const length = dimension(profile.patternLength);
  const rows = Number.isFinite(profile.rows)
    ? Math.max(1, Math.min(20, Math.floor(profile.rows)))
    : 1;
  const steps: PreviewPoint[] = [];
  if (profile.pattern === "rectangle") {
    steps.push(
      { x: width, y: 0 },
      { x: 0, y: -length },
      { x: -width, y: 0 },
      { x: 0, y: length },
    );
  } else if (profile.pattern === "snake") {
    for (let row = 0; row < rows; row++) {
      steps.push({ x: row % 2 === 0 ? width : -width, y: 0 });
      if (row + 1 < rows) steps.push({ x: 0, y: -length });
    }
    if (rows % 2 === 1) steps.push({ x: -width, y: 0 });
    for (let row = 1; row < rows; row++) steps.push({ x: 0, y: length });
  }
  const rotation = [0, 90, 180, 270].includes(profile.patternRotation ?? 0)
    ? (profile.patternRotation ?? 0)
    : 0;
  const points: PreviewPoint[] = [{ x: 0, y: 0 }];
  for (const step of steps) {
    let x = profile.patternInvert ? -step.x : step.x;
    let y = step.y;
    if (rotation === 90) [x, y] = [-y, x];
    else if (rotation === 180) [x, y] = [-x, -y];
    else if (rotation === 270) [x, y] = [y, -x];
    const last = points[points.length - 1];
    points.push({ x: last.x + x, y: last.y + y });
  }
  return points;
}

export function previewGatherGeometry(profile: BssProfile, automatic: boolean) {
  const points = previewPath(profile);
  const radius = Math.max(
    1,
    ...points.map(({ x, y }) => Math.max(Math.abs(x), Math.abs(y))),
  );
  const position = profile.fieldPosition ?? "center";
  const index = GATHER_FIELD_POSITIONS.indexOf(position);
  const studs = profile.fieldOffsetStuds ?? FIELD_OFFSET_STUDS.default;
  if (
    !automatic ||
    profile.pattern === "script" ||
    position === "center" ||
    index < 0 ||
    !Number.isInteger(studs) ||
    studs < FIELD_OFFSET_STUDS.min ||
    studs > FIELD_OFFSET_STUDS.max
  ) {
    return { points, scale: 78 / radius, placement: undefined };
  }
  // The picker is row-major in arrival-camera directions (top = forward).
  const placement = {
    x: ((index % 3) - 1) * studs,
    y: (Math.floor(index / 3) - 1) * studs,
    studs,
  };
  const calibratedLeg = profile.movement?.legStuds ?? 8;
  const leg = calibratedLeg >= 0.25 && calibratedLeg <= 200 ? calibratedLeg : 8;
  return {
    points: points.map(({ x, y }) => ({
      x: placement.x + x * leg,
      y: placement.y + y * leg,
    })),
    // Keep the route endpoint and scale fixed when the pattern is rotated or
    // mirrored. A square envelope fits every orientation around Gather start.
    scale: 78 / (studs + (points.length === 1 ? 0 : radius * leg)),
    placement,
  };
}

const corners = [
  {
    name: "top-left",
    rotation: 270,
    Icon: ArrowUpLeft,
    position: "left-1.5 top-1.5",
  },
  {
    name: "top-right",
    rotation: 0,
    Icon: ArrowUpRight,
    position: "right-1.5 top-1.5",
  },
  {
    name: "bottom-left",
    rotation: 180,
    Icon: ArrowDownLeft,
    position: "left-1.5 bottom-1.5",
  },
  {
    name: "bottom-right",
    rotation: 90,
    Icon: ArrowDownRight,
    position: "right-1.5 bottom-1.5",
  },
] as const;

export default function FieldPathPreview({
  profile,
  onChange,
  disabled,
  navigation,
}: {
  profile: BssProfile;
  onChange: (changes: Partial<BssProfile>) => void;
  disabled: boolean;
  navigation?: NavigationRouteContext;
}) {
  const [selectedView, setView] = useState<"gather" | "field" | "return">(
    "gather",
  );
  const [previewHiveSlot, setPreviewHiveSlot] = useState<number>();
  const automatic = navigation?.enabled === true;
  const view = automatic ? selectedView : "gather";
  const kind = view === "return" ? "return" : "field";
  const pineReturn = isPineTreeReturn(kind, profile.field);
  const pineShortcut = pineReturn && !!navigation && navigation.beeCount >= 25;
  const fastPine =
    pineShortcut &&
    navigation?.moveMethod === "cannon" &&
    navigation.fastPineReturn;
  const { route, loading: routeLoading } = useSentraRoutePreview(
    kind,
    profile.field,
    view !== "gather" && navigation
      ? { ...navigation, hiveSlot: previewHiveSlot ?? navigation.hiveSlot }
      : undefined,
  );
  const marker = `path-${useId().replace(/:/g, "")}`;
  const { points, scale, placement } = previewGatherGeometry(
    profile,
    automatic,
  );
  const stationary = points.length === 1;
  const startX = 128 + points[0].x * scale;
  const startY = 128 + points[0].y * scale;
  const separateMarkers =
    placement && Math.hypot(startX - 128, startY - 128) >= 18;
  const heading = placement
    ? [
        placement.y < 0 ? "forward" : placement.y > 0 ? "backward" : "",
        placement.x < 0 ? "left" : placement.x > 0 ? "right" : "",
      ]
        .filter(Boolean)
        .join(" and ")
    : "";
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  const path = points
    .map(
      (point, index) =>
        `${index ? "L" : "M"}${128 + point.x * scale},${128 + point.y * scale}`,
    )
    .join(" ");
  const rotation = [0, 90, 180, 270].includes(profile.patternRotation ?? 0)
    ? (profile.patternRotation ?? 0)
    : 0;
  const selectedRotation = (rotation + (profile.patternInvert ? 270 : 0)) % 360;

  const routeGeometry = (() => {
    const pts = route?.points ?? [];
    if (pts.length === 0) return null;
    const rMinX = Math.min(...pts.map((p) => p.x));
    const rMaxX = Math.max(...pts.map((p) => p.x));
    const rMinY = Math.min(...pts.map((p) => p.y));
    const rMaxY = Math.max(...pts.map((p) => p.y));
    const span = Math.max(1, rMaxX - rMinX, rMaxY - rMinY);
    const pad = 42;
    const rScale = (256 - pad * 2) / span;
    const cx = (rMinX + rMaxX) / 2;
    const cy = (rMinY + rMaxY) / 2;
    const mapped = pts.map((p) => ({
      x: 128 + (p.x - cx) * rScale,
      y: 128 + (p.y - cy) * rScale,
      cannon: p.cannon,
    }));
    return {
      mapped,
      svgPath: mapped
        .map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(" "),
    };
  })();

  return (
    <section
      className="w-full min-w-0 max-w-60 space-y-1.5 self-start"
      aria-label="Farming path preview"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">
            {view === "gather"
              ? "Farming path"
              : view === "field"
                ? "Sentra route · To field"
                : "Sentra route · Return"}
          </p>
          <p className="mt-0.5 text-2xs text-[var(--color-text-muted)]">
            {view === "gather"
              ? `${profile.field} · ${profile.pattern}`
              : (route?.file ?? `${profile.field} · Lua travel`)}
          </p>
        </div>
        {view === "gather" && (
          <div className="flex gap-0.5">
            <Button
              type="button"
              size="iconSm"
              variant="ghost"
              aria-label="Rotate farming path"
              title="Rotate path 90°"
              disabled={disabled || stationary}
              onClick={() =>
                onChange({
                  patternRotation: ((profile.patternRotation ?? 0) + 90) % 360,
                })
              }
            >
              <RotateCw size={15} />
            </Button>
            <Button
              type="button"
              size="iconSm"
              variant={profile.patternInvert ? "secondary" : "ghost"}
              aria-label="Mirror farming path"
              aria-pressed={profile.patternInvert ?? false}
              title="Mirror path"
              disabled={disabled || stationary}
              onClick={() =>
                onChange({ patternInvert: !profile.patternInvert })
              }
            >
              <FlipHorizontal2 size={15} />
            </Button>
          </div>
        )}
      </div>
      {automatic && (
        <div
          className="grid grid-cols-3 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-0.5"
          role="group"
          aria-label="Path view mode"
        >
          {(
            [
              ["gather", "Gather"],
              ["field", "To field"],
              ["return", "Return"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              aria-pressed={view === id}
              className={`min-h-6 rounded px-2 text-2xs transition-colors ${view === id ? "bg-[var(--color-surface-hover)] font-medium text-[var(--color-text-primary)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {view !== "gather" && navigation ? (
        <>
          <Field label="Preview hive slot">
            <select
              className={inputClass}
              value={previewHiveSlot ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                setPreviewHiveSlot(value ? Number(value) : undefined);
              }}
            >
              <option value="">Preferred (Hive {navigation.hiveSlot})</option>
              {Array.from({ length: 6 }, (_, index) => (
                <option key={index + 1} value={index + 1}>
                  Hive {index + 1}
                </option>
              ))}
            </select>
          </Field>
          <p className="text-2xs text-[var(--color-text-muted)]">
            Preview only; the run uses the claimed hive.
          </p>
          {pineReturn && (
            <p className="text-2xs text-[var(--color-text-secondary)]">
              {fastPine ? "Fast Pine return" : "Pine Tree walk return"}
            </p>
          )}
          <div
            className="relative aspect-square w-full max-w-40 overflow-hidden rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-app-bg)]"
            style={{
              backgroundImage:
                "radial-gradient(ellipse at center, color-mix(in srgb, var(--accent-color) 8%, transparent), transparent 75%)",
            }}
          >
            <svg
              viewBox="0 0 256 256"
              className="h-full w-full"
              role="img"
              aria-label={`Sentra route preview for ${profile.field}`}
            >
              <defs>
                <marker
                  id={`${marker}-route`}
                  viewBox="0 0 8 8"
                  refX="5"
                  refY="4"
                  markerWidth="4"
                  markerHeight="4"
                  orient="auto"
                >
                  <path d="M0 0L8 4L0 8Z" fill="var(--accent-color)" />
                </marker>
              </defs>
              <rect
                x="16"
                y="16"
                width="224"
                height="224"
                rx="13"
                fill="none"
                stroke="var(--color-border)"
              />
              {[48, 80, 112, 144, 176, 208].map((value) => (
                <g
                  key={value}
                  stroke="var(--color-border)"
                  strokeWidth="0.6"
                  opacity="0.65"
                >
                  <line x1={value} y1="20" x2={value} y2="236" />
                  <line x1="20" y1={value} x2="236" y2={value} />
                </g>
              ))}
              {routeGeometry && (
                <>
                  <path
                    d={routeGeometry.svgPath}
                    fill="none"
                    stroke="var(--accent-color)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={route?.usesCannon ? "6 4" : undefined}
                    markerEnd={`url(#${marker}-route)`}
                  />
                  <circle
                    cx={routeGeometry.mapped[0].x}
                    cy={routeGeometry.mapped[0].y}
                    r="6"
                    fill="var(--color-surface)"
                  />
                  <circle
                    cx={routeGeometry.mapped[0].x}
                    cy={routeGeometry.mapped[0].y}
                    r="3.5"
                    fill="var(--color-text-primary)"
                  />
                  <text
                    x={Math.min(168, routeGeometry.mapped[0].x + 8)}
                    y={Math.max(28, routeGeometry.mapped[0].y - 6)}
                    fontSize="13"
                    fill="var(--color-text-secondary)"
                  >
                    {view === "field" ? "Hive" : profile.field}
                  </text>
                </>
              )}
            </svg>
            {!routeGeometry && (
              <div className="absolute inset-0 grid place-items-center p-4 text-center text-xs text-[var(--color-text-muted)]">
                {routeLoading
                  ? "Simulating Sentra Lua route…"
                  : "Route preview unavailable"}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-[var(--color-text-muted)]">
            <span className="truncate font-mono text-3xs">
              {route
                ? `${route.stepCount} steps${route.usesCannon ? " · Cannon" : ""}`
                : "Lua travel path"}
            </span>
            <span className="shrink-0 tabular-nums">
              {route
                ? `~${route.estimatedSeconds}s · Walk ${route.walkSeconds}s / ${pineShortcut ? "Fast Pine" : "Cannon"} ${route.cannonSeconds}s`
                : "—"}
            </span>
          </div>
        </>
      ) : (
        <>
          <div
            className="relative aspect-square w-full max-w-40 overflow-hidden rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-app-bg)]"
            style={{
              backgroundImage:
                "radial-gradient(ellipse at center, color-mix(in srgb, var(--accent-color) 8%, transparent), transparent 75%)",
            }}
          >
            <svg
              viewBox="0 0 256 256"
              className="h-full w-full"
              role="img"
              aria-label={
                placement
                  ? `${stationary ? "Stationary gathering" : `${profile.pattern} path`} with placement offset ${heading}`
                  : stationary
                    ? "Stationary gathering at the starting point"
                    : `${profile.pattern} path relative to the starting point`
              }
              aria-describedby={placement ? `${marker}-placement` : undefined}
            >
              <defs>
                <marker
                  id={marker}
                  viewBox="0 0 8 8"
                  refX="5"
                  refY="4"
                  markerWidth="4"
                  markerHeight="4"
                  orient="auto"
                >
                  <path d="M0 0L8 4L0 8Z" fill="var(--accent-color)" />
                </marker>
              </defs>
              <rect
                x="16"
                y="16"
                width="224"
                height="224"
                rx="13"
                fill="none"
                stroke="var(--color-border)"
              />
              {[48, 80, 112, 144, 176, 208].map((value) => (
                <g
                  key={value}
                  stroke="var(--color-border)"
                  strokeWidth="0.6"
                  opacity="0.65"
                >
                  <line x1={value} y1="20" x2={value} y2="236" />
                  <line x1="20" y1={value} x2="236" y2={value} />
                </g>
              ))}
              <path
                d="M128 24V232M24 128H232"
                fill="none"
                stroke="var(--color-text-muted)"
                opacity="0.3"
                strokeDasharray="3 5"
              />
              {!stationary && (
                <>
                  <rect
                    x={128 + minX * scale}
                    y={128 + minY * scale}
                    width={Math.max(1, (maxX - minX) * scale)}
                    height={Math.max(1, (maxY - minY) * scale)}
                    rx="3"
                    fill="var(--accent-color)"
                    opacity="0.09"
                  />
                  <path
                    d={path}
                    fill="none"
                    stroke="var(--accent-color)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    markerEnd={`url(#${marker})`}
                  />
                  {points.slice(1, -1).map((point, index) => (
                    <circle
                      key={index}
                      cx={128 + point.x * scale}
                      cy={128 + point.y * scale}
                      r="2"
                      fill="var(--accent-color)"
                    />
                  ))}
                </>
              )}
              {separateMarkers && (
                <g stroke="var(--color-text-secondary)" strokeWidth="2">
                  <line
                    x1="128"
                    y1="128"
                    x2={startX}
                    y2={startY}
                    strokeDasharray="5 4"
                    strokeLinecap="round"
                  />
                  <circle cx="128" cy="128" r="5" fill="var(--color-app-bg)" />
                </g>
              )}
              <circle
                cx={startX}
                cy={startY}
                r="8"
                fill="var(--color-surface)"
              />
              <circle
                cx={startX}
                cy={startY}
                r={placement ? 5 : 4}
                fill={
                  placement
                    ? "var(--accent-color)"
                    : "var(--color-text-primary)"
                }
              />
              {!placement && (
                <text
                  x="138"
                  y="144"
                  fontSize="13"
                  fill="var(--color-text-secondary)"
                >
                  Start
                </text>
              )}
            </svg>
            {corners.map(({ name, rotation, Icon, position }) => {
              const selected = !stationary && rotation === selectedRotation;
              return (
                <button
                  key={name}
                  type="button"
                  aria-label={`Farm toward ${name}`}
                  title={`Farm toward ${name}`}
                  aria-pressed={selected}
                  disabled={disabled || stationary}
                  onClick={() =>
                    onChange({
                      patternRotation: rotation,
                      patternInvert: false,
                    })
                  }
                  className={`absolute ${position} grid size-6 place-items-center rounded-md border transition-colors disabled:opacity-35 ${selected ? "border-[var(--accent-color)] bg-[var(--accent-color)] text-[var(--accent-color-foreground)] shadow-sm" : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)]"}`}
                >
                  <Icon size={14} />
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-2xs text-[var(--color-text-muted)]">
            <span>
              {placement
                ? "Placement overlay"
                : "Relative to your starting point"}
            </span>
            <span className="shrink-0 tabular-nums">
              {stationary
                ? placement
                  ? "No pattern movement"
                  : "No movement"
                : `${profile.patternRepetitions ?? 1}× pattern`}
            </span>
          </div>
          {placement && (
            <div
              id={`${marker}-placement`}
              className="space-y-1 text-2xs leading-snug text-[var(--color-text-secondary)]"
            >
              {separateMarkers && (
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full border border-current"
                    />
                    Route endpoint
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full bg-[var(--accent-color)]"
                    />
                    Gather start
                  </span>
                </div>
              )}
              <p>
                {separateMarkers && "Dashed: "}
                {placement.studs} {placement.studs === 1 ? "stud" : "studs"} per
                axis out and back.
              </p>
              <p className="text-[var(--color-text-muted)]">
                {!separateMarkers &&
                  "Route endpoint and Gather start overlap at this scale. "}
                Configured movement, not a field map.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
