import { useRef, useState, type PointerEvent } from "react";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { PlanterIcon } from "./PlanterIcon";
import {
  blockEnd,
  DAY_MINUTES,
  durationLabel,
  ROTATION_STEP_MINUTES,
  rotationFits,
  utcTime,
} from "./planterSettings";
import type { PlanterLane, PlanterRotation, PlanterSchedule } from "./types";

type Adjustment = {
  pointer: number;
  id: string;
  initial: PlanterRotation;
  mode: "move" | "resize";
  x: number;
  width: number;
  moved: boolean;
  next: PlanterRotation;
};

export const rotationPosition = (minute: number) =>
  `${(minute / DAY_MINUTES) * 100}%`;

export default function PlanterRotationLane({
  lane,
  jobs,
  planters,
  now,
  disabled,
  canAdd,
  setupIssues,
  onAdd,
  onEdit,
  onAdjust,
}: {
  lane: PlanterLane;
  jobs: PlanterSchedule[];
  planters: PlanterSchedule[];
  now: number;
  disabled: boolean;
  canAdd: boolean;
  setupIssues: ReadonlySet<string>;
  onAdd?: (opener: HTMLButtonElement) => void;
  onEdit?: (id: string, opener: HTMLButtonElement) => void;
  onAdjust?: (id: string, next: PlanterRotation) => void;
}) {
  const chart = useRef<HTMLDivElement>(null);
  const adjustment = useRef<Adjustment | null>(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<{
    id: string;
    block: PlanterRotation;
  } | null>(null);
  const interval = jobs.find((job) => !job.rotation);
  const active = jobs.filter(
    (job) => job.enabled && !setupIssues.has(job.id),
  ).length;
  const rotations = jobs.flatMap((job) =>
    job.rotation ? [{ job, rotation: job.rotation }] : [],
  );
  const utcMinute = (now % (DAY_MINUTES * 60_000)) / 60_000;

  function begin(
    event: PointerEvent<HTMLButtonElement>,
    job: PlanterSchedule,
    mode: Adjustment["mode"],
  ) {
    suppressClick.current = false;
    if (
      disabled ||
      !onAdjust ||
      event.button !== 0 ||
      adjustment.current ||
      !job.rotation
    )
      return;
    const width = chart.current?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    adjustment.current = {
      id: job.id,
      pointer: event.pointerId,
      initial: job.rotation,
      next: job.rotation,
      mode,
      x: event.clientX,
      width,
      moved: false,
    };
  }

  function move(event: PointerEvent<HTMLElement>) {
    const drag = adjustment.current;
    if (!drag || event.pointerId !== drag.pointer) return;
    const pixels = event.clientX - drag.x;
    if (!drag.moved && Math.abs(pixels) < 4) return;
    drag.moved = true;
    const step = ROTATION_STEP_MINUTES;
    const delta =
      Math.round(((pixels / drag.width) * DAY_MINUTES) / step) * step;
    const block = drag.initial;
    const next =
      drag.mode === "move"
        ? {
            ...block,
            startMinute: Math.min(
              DAY_MINUTES - block.durationMinutes,
              Math.max(0, block.startMinute + delta),
            ),
          }
        : {
            ...block,
            durationMinutes: Math.min(
              DAY_MINUTES - block.startMinute,
              Math.max(step, block.durationMinutes + delta),
            ),
          };
    if (rotationFits(planters, drag.id, next)) drag.next = next;
    setPreview({ id: drag.id, block: drag.next });
  }

  function end(event: PointerEvent<HTMLElement>, commit: boolean) {
    const drag = adjustment.current;
    if (!drag || event.pointerId !== drag.pointer) return;
    adjustment.current = null;
    setPreview(null);
    if (!commit || !drag.moved) return;
    suppressClick.current = true;
    if (!disabled) onAdjust?.(drag.id, drag.next);
  }

  function select(
    id: string,
    opener: HTMLButtonElement,
    pointerClick: boolean,
  ) {
    if (pointerClick && suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    onEdit?.(id, opener);
  }

  return (
    <div
      role="group"
      aria-label={`Planter slot ${lane}`}
      className="grid min-h-16 grid-cols-[minmax(100px,1fr)_minmax(205px,4fr)] items-center gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2 py-2"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <p className="text-xs font-semibold">Lane {lane}</p>
          <p className="text-2xs text-[var(--color-text-muted)]">
            {interval
              ? "Repeating interval"
              : jobs.length
                ? `${active}/${jobs.length} active`
                : "Available"}
          </p>
        </div>
        {onAdd && !interval && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-1 mt-0.5 h-6 gap-1 px-1 text-2xs text-[var(--color-text-secondary)]"
            aria-label={`Add block to lane ${lane}`}
            aria-haspopup="dialog"
            disabled={disabled || !canAdd}
            onClick={(event) => onAdd(event.currentTarget)}
          >
            <Plus size={12} aria-hidden="true" /> Add block
          </Button>
        )}
      </div>
      {interval ? (
        <button
          type="button"
          aria-label={`Edit ${interval.name || interval.field}`}
          aria-haspopup="dialog"
          title="Edit this interval"
          className="inline-flex min-h-11 w-fit max-w-full min-w-0 items-center gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-left hover:border-[var(--color-border-strong)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] disabled:opacity-60"
          disabled={disabled || !onEdit}
          onClick={(event) => onEdit?.(interval.id, event.currentTarget)}
        >
          <PlanterIcon name={interval.name} />
          <span className="grid min-w-0">
            <span className="truncate text-xs font-medium">
              {interval.name || interval.field}
            </span>
            <span className="truncate text-2xs text-[var(--color-text-secondary)]">
              {interval.field} · Every {durationLabel(interval.intervalMinutes)}
              {setupIssues.has(interval.id)
                ? " · Needs setup"
                : interval.enabled
                  ? ""
                  : " · Off"}
            </span>
          </span>
          <Pencil
            size={12}
            className="ml-1 shrink-0 text-[var(--color-text-muted)]"
            aria-hidden="true"
          />
        </button>
      ) : (
        <div
          ref={chart}
          className="relative h-11 min-w-0 border-x border-[var(--color-border)]"
          onPointerMove={move}
          onPointerUp={(event) => end(event, true)}
          onPointerCancel={(event) => end(event, false)}
          onLostPointerCapture={(event) => end(event, false)}
        >
          {[25, 50, 75].map((tick) => (
            <div
              key={tick}
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 border-l border-dashed border-[var(--color-border)]"
              style={{ left: `${tick}%` }}
            />
          ))}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 border-l border-[var(--accent-color)] opacity-50"
            style={{ left: rotationPosition(utcMinute) }}
          />
          {!jobs.length && (
            <p className="absolute inset-0 grid place-items-center text-xs text-[var(--color-text-muted)]">
              No routine assigned
            </p>
          )}
          {rotations.map(({ job, rotation }) => {
            const dragging = preview?.id === job.id;
            const block = dragging ? preview.block : rotation;
            const name = job.name.trim() || job.field;
            const issue = setupIssues.has(job.id);
            const label = `${name} · ${job.field} · ${utcTime(block.startMinute)}–${utcTime(blockEnd(block))} UTC${issue ? " · Needs setup" : job.enabled ? "" : " · Off"}`;
            return (
              <div
                key={job.id}
                className={`@container absolute inset-y-0.5 flex min-w-0 rounded border ${dragging ? "z-10" : "focus-within:z-10"} ${job.enabled && !issue ? "border-[var(--accent-color)] bg-[var(--accent-color)]/20" : "border-[var(--color-border-strong)] bg-[var(--color-surface-hover)]"}`}
                style={{
                  left: rotationPosition(block.startMinute),
                  width: rotationPosition(block.durationMinutes),
                }}
                title={label}
              >
                <button
                  type="button"
                  aria-label={`Edit ${label}`}
                  aria-haspopup="dialog"
                  tabIndex={-1}
                  disabled={disabled || (!onEdit && !onAdjust)}
                  onPointerDown={(event) => begin(event, job, "move")}
                  onClick={(event) =>
                    select(job.id, event.currentTarget, event.detail > 0)
                  }
                  className="flex min-w-0 flex-1 touch-none items-center gap-1 overflow-hidden rounded text-left leading-tight select-none focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] enabled:cursor-grab enabled:active:cursor-grabbing @min-[35px]:px-0.5"
                >
                  <PlanterIcon
                    name={job.name}
                    className="hidden size-5 shrink-0 @min-[35px]:block"
                  />
                  <span className="hidden min-w-0 @min-[78px]:grid">
                    <span className="truncate text-2xs font-semibold">
                      {name}
                    </span>
                    <span className="truncate text-3xs tabular-nums text-[var(--color-text-secondary)]">
                      {durationLabel(block.durationMinutes)}
                    </span>
                  </span>
                </button>
                {onAdjust && (
                  <button
                    type="button"
                    aria-label={`Resize ${name}`}
                    title="Drag the right edge to resize"
                    tabIndex={-1}
                    disabled={disabled}
                    className={`${dragging && adjustment.current?.mode === "resize" ? "block" : "hidden @min-[32px]:block"} m-0.5 w-2 shrink-0 touch-none cursor-ew-resize rounded border-l border-[var(--color-text-muted)]/45 bg-[var(--color-surface)]/40 hover:bg-[var(--color-surface)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]`}
                    onPointerDown={(event) => begin(event, job, "resize")}
                    onClick={(event) =>
                      select(job.id, event.currentTarget, event.detail > 0)
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
      {onEdit && rotations.length > 0 && (
        <div
          role="group"
          aria-label={`Lane ${lane} block editors`}
          className="col-span-2 flex min-w-0 flex-wrap gap-1.5 border-t border-[var(--color-border)] pt-2"
        >
          {rotations.map(({ job, rotation }) => {
            const name = job.name.trim() || job.field;
            const time = `${utcTime(rotation.startMinute)}–${utcTime(blockEnd(rotation))}`;
            const state = setupIssues.has(job.id)
              ? "Needs setup"
              : job.enabled
                ? ""
                : "Off";
            return (
              <button
                key={job.id}
                type="button"
                aria-label={`Edit ${name} · ${time} UTC · ${job.field}${state ? ` · ${state}` : ""}`}
                aria-haspopup="dialog"
                title={`Edit ${name} · ${job.field} · ${time} UTC`}
                disabled={disabled}
                onClick={(event) => onEdit(job.id, event.currentTarget)}
                className="inline-flex min-h-10 max-w-full min-w-0 items-center gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] px-1.5 py-1 text-left hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] disabled:opacity-50"
              >
                <PlanterIcon name={job.name} className="size-7 shrink-0" />
                <span className="grid min-w-0">
                  <span className="truncate text-xs font-medium">{name}</span>
                  <span className="truncate text-2xs tabular-nums text-[var(--color-text-secondary)]">
                    {job.field} · {time}
                  </span>
                </span>
                {state && (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-3xs ${state === "Off" ? "bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]" : "bg-amber-500/15 text-[var(--color-text-primary)]"}`}
                  >
                    {state}
                  </span>
                )}
                <Pencil
                  size={12}
                  className="shrink-0 text-[var(--color-text-muted)]"
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
