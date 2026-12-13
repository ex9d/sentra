import { useId } from "react";
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  ChevronRight,
  CircleDot,
  MapPin,
  type LucideIcon,
} from "lucide-react";
import { Field, inputClass } from "./controls";
import {
  FIELD_OFFSET_STUDS,
  GATHER_FIELD_POSITIONS,
  type GatherFieldPosition,
} from "./types";

const tiles: Record<GatherFieldPosition, [label: string, icon: LucideIcon]> = {
  topLeft: ["Top left", ArrowUpLeft],
  top: ["Top", ArrowUp],
  topRight: ["Top right", ArrowUpRight],
  left: ["Left", ArrowLeft],
  center: ["Center", CircleDot],
  right: ["Right", ArrowRight],
  bottomLeft: ["Bottom left", ArrowDownLeft],
  bottom: ["Bottom", ArrowDown],
  bottomRight: ["Bottom right", ArrowDownRight],
};

const distances = Array.from(
  { length: FIELD_OFFSET_STUDS.max - FIELD_OFFSET_STUDS.min + 1 },
  (_, i) => FIELD_OFFSET_STUDS.min + i,
);

export default function FieldPositionPicker({
  position,
  distance,
  unavailable,
  onPosition,
  onDistance,
}: {
  position: GatherFieldPosition;
  distance: number;
  unavailable?: string;
  onPosition: (position: GatherFieldPosition) => void;
  onDistance: (distance: number) => void;
}) {
  const id = useId();
  const inactive = !!unavailable;
  const selection = inactive
    ? position === "center"
      ? "Unavailable"
      : `${tiles[position][0]} · inactive`
    : tiles[position][0];
  return (
    <details className="group min-w-0 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40">
      <summary className="flex min-h-8 cursor-pointer list-none flex-wrap items-center gap-2 rounded-[var(--content-radius)] px-2 py-1 text-xs font-medium text-[var(--color-text-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <MapPin size={14} aria-hidden="true" /> Field position
        </span>
        <span className="rounded-full bg-[var(--color-surface)] px-2 py-0.5 text-3xs font-normal text-[var(--color-text-muted)]">
          {selection}
        </span>
        <ChevronRight
          size={13}
          aria-hidden="true"
          className="ml-auto shrink-0 transition-transform group-open:rotate-90"
        />
      </summary>
      <div className="flex flex-wrap items-start gap-3 border-t border-[var(--color-border)] p-2.5">
        <fieldset
          disabled={inactive}
          aria-describedby={`${id}-description`}
          className="min-w-0"
        >
          <legend className="sr-only">Gather start position</legend>
          <div className="grid size-28 grid-cols-3 grid-rows-3 gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-1">
            {GATHER_FIELD_POSITIONS.map((value) => {
              const [label, Icon] = tiles[value];
              return (
                <label key={value} title={label} className="relative">
                  <input
                    type="radio"
                    name={`${id}-position`}
                    aria-label={label}
                    value={value}
                    checked={value === position}
                    onChange={() => onPosition(value)}
                    className="peer sr-only"
                  />
                  <span className="grid size-full cursor-pointer place-items-center rounded border border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] peer-checked:border-[var(--accent-color)] peer-checked:bg-[var(--accent-color)]/15 peer-checked:text-[var(--accent-color-text)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--focus-ring)] peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
                    <Icon size={16} aria-hidden="true" />
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="min-w-32 max-w-sm flex-1 space-y-1.5">
          <p
            id={`${id}-description`}
            className="text-2xs leading-relaxed text-[var(--color-text-secondary)]"
          >
            {unavailable ??
              "Center keeps the route’s normal start. Directions follow the arrival camera (top is forward), not measured field edges."}
          </p>
          <div className="max-w-40">
            <Field label="Offset distance (studs)">
              <select
                className={inputClass}
                value={distance}
                disabled={inactive || position === "center"}
                onChange={(event) => onDistance(Number(event.target.value))}
              >
                {distances.map((studs) => (
                  <option key={studs}>{studs}</option>
                ))}
              </select>
            </Field>
          </div>
          {!inactive && (
            <p className="text-2xs text-[var(--color-text-muted)]">
              Distance applies per axis. Sentra walks back before the hive
              return route.
            </p>
          )}
        </div>
      </div>
    </details>
  );
}
