import { useEffect, useId, useState, type Ref } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Pencil,
  Plus,
  Sprout,
} from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { PlanterIcon } from "./PlanterIcon";
import PlanterRotationLane, { rotationPosition } from "./PlanterRotationLane";
import {
  enabledPlanterHead,
  findRotationPlacement,
  MAX_PLANTER_TRACKS,
  PLANTER_LANES,
  planterLanes,
  rescheduleBlock,
  rotationFits,
  utcTime,
  validPlanterVisitTime,
} from "./planterSettings";
import type { PlanterRotation, PlanterSchedule } from "./types";
import { compareVisitOrder } from "./visitSchedule";

const HOUR = 60 * 60 * 1000;
const timeLabel = (value: number) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
const dateLabel = (value: number) =>
  new Date(value).toLocaleDateString([], { month: "short", day: "numeric" });
const fullDate = (value: number) => new Date(value).toLocaleString();

export function planterScheduleStatus(planter: PlanterSchedule, now: number) {
  if (!planter.enabled) return "disabled";
  if (!validPlanterVisitTime(planter.nextDueAt)) return "invalid";
  return planter.nextDueAt <= now ? "due" : "scheduled";
}

export function planterTimelineWindow(
  now: number,
  hours: 12 | 24 | 48,
  page: number,
) {
  const start = Math.floor(now / HOUR) * HOUR + page * hours * HOUR;
  return { start, end: start + hours * HOUR };
}

function intervalLabel(minutes: number) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "Choose an interval";
  return minutes % 60 === 0 ? `Every ${minutes / 60}h` : `Every ${minutes}m`;
}

const statusLabels = {
  setup: "Needs setup",
  disabled: "Off",
  invalid: "Needs a time",
  due: "Due",
  scheduled: "Scheduled",
};

const statusStyles = {
  setup: "text-[var(--color-text-primary)] bg-amber-500/15",
  disabled: "text-[var(--color-text-muted)] bg-[var(--color-surface-hover)]",
  invalid: "text-[var(--color-text-primary)] bg-amber-500/15",
  due: "text-[var(--color-text-primary)] bg-amber-500/15",
  scheduled: "text-[var(--color-text-primary)] bg-emerald-500/15",
};

export default function PlanterTimeline({
  planters,
  headingRef,
  needsSetup,
  onChange,
  disabled = false,
  onEdit,
  onAddBlock,
  onAddInterval,
}: {
  planters: PlanterSchedule[];
  headingRef?: Ref<HTMLHeadingElement>;
  needsSetup?: (job: PlanterSchedule) => boolean;
  onChange?: (next: PlanterSchedule[]) => void;
  disabled?: boolean;
  onEdit?: (id: string, opener: HTMLButtonElement) => void;
  onAddBlock?: (block: PlanterRotation, opener: HTMLButtonElement) => void;
  onAddInterval?: (opener: HTMLButtonElement) => void;
}) {
  const headingId = useId();
  const [now, setNow] = useState(Date.now);
  const [hours, setHours] = useState<12 | 24 | 48>(24);
  const [page, setPage] = useState(0);
  const [viewOverride, setView] = useState<"rotation" | "visits">();
  const view =
    viewOverride ??
    (planters.length === 0 || planters.some((job) => job.rotation)
      ? "rotation"
      : "visits");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const { start, end } = planterTimelineWindow(now, hours, page);
  const position = (timestamp: number) =>
    Math.max(0, Math.min(100, ((timestamp - start) / (end - start)) * 100));
  const nowVisible = now >= start && now <= end;
  const lanes = planterLanes(planters);
  const setupIssues = new Set(
    planters.filter((job) => needsSetup?.(job)).map((job) => job.id),
  );
  const laneHeads = lanes.map((lane) => enabledPlanterHead(lane) ?? lane[0]);
  const scheduledHeads = laneHeads.filter(
    (head) =>
      head?.enabled &&
      !setupIssues.has(head.id) &&
      validPlanterVisitTime(head.nextDueAt),
  );
  const emptyLane = lanes.findIndex((lane) => !lane.length);
  const placements = PLANTER_LANES.map((lane, index) =>
    findRotationPlacement(lanes[index], lane, now),
  );
  const nextPlacement = placements[emptyLane] ?? placements.find(Boolean);
  const nextDue = scheduledHeads.sort(compareVisitOrder)[0];
  const addBlock = (block: PlanterRotation, opener: HTMLButtonElement) => {
    setView("rotation");
    onAddBlock?.(block, opener);
  };
  const updateBlock = (id: string, block: PlanterRotation) => {
    if (!onChange || !rotationFits(planters, id, block)) return;
    const now = Date.now();
    const adjusted = planters.map((job) =>
      job.id === id ? rescheduleBlock(job, block, now) : job,
    );
    if (adjusted.some((job, index) => job !== planters[index]))
      onChange(adjusted);
  };

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 space-y-3 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <CalendarDays
            size={34}
            className="shrink-0 rounded-[var(--control-radius)] bg-[var(--accent-color)]/12 p-2 text-[var(--accent-color-text)]"
            aria-hidden="true"
          />
          <div>
            <h3
              id={headingId}
              ref={headingRef}
              tabIndex={-1}
              className="w-fit rounded-sm text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Planter schedule
            </h3>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Choose a field and time. Sentra supplies the route from your hive.
            </p>
          </div>
        </div>
        <div
          role="group"
          aria-label="Planter actions"
          className="flex flex-wrap items-center gap-1.5"
        >
          {onAddBlock && (
            <Button
              type="button"
              size="sm"
              className="gap-1.5 text-xs"
              aria-haspopup="dialog"
              disabled={disabled || !nextPlacement}
              onClick={(event) =>
                nextPlacement && addBlock(nextPlacement, event.currentTarget)
              }
            >
              <Plus size={15} aria-hidden="true" /> Add daily block
            </Button>
          )}
          {onAddInterval && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              aria-haspopup="dialog"
              disabled={disabled || emptyLane < 0}
              onClick={(event) => onAddInterval(event.currentTarget)}
            >
              <Clock3 size={14} aria-hidden="true" /> Add interval
            </Button>
          )}
        </div>
      </header>
      <div className="min-w-0 space-y-2.5">
        <div
          role="group"
          aria-label="Planter schedule summary"
          className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-3 py-2 text-xs"
        >
          <p className="shrink-0 font-medium tabular-nums">
            {scheduledHeads.length}/{MAX_PLANTER_TRACKS} lanes active
          </p>
          <div className="flex min-w-0 grow basis-56 items-center gap-2">
            {nextDue ? (
              <>
                <PlanterIcon name={nextDue.name} className="size-7 shrink-0" />
                <p className="min-w-0 wrap-break-word text-[var(--color-text-secondary)]">
                  <span className="font-medium text-[var(--color-text-primary)]">
                    Next visit: {nextDue.name.trim() || nextDue.field}
                  </span>
                  {" · "}
                  <span className="whitespace-nowrap">{nextDue.field}</span>
                  {" · "}
                  {nextDue.nextDueAt <= now ? (
                    <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-medium text-[var(--color-text-primary)]">
                      Due now
                    </span>
                  ) : (
                    <time
                      dateTime={new Date(nextDue.nextDueAt).toISOString()}
                      className="whitespace-nowrap tabular-nums"
                    >
                      {dateLabel(nextDue.nextDueAt)} at{" "}
                      {timeLabel(nextDue.nextDueAt)} local
                    </time>
                  )}
                </p>
              </>
            ) : (
              <p className="text-[var(--color-text-secondary)]">
                {planters.length
                  ? "No scheduled visits"
                  : "No planter visits yet"}
              </p>
            )}
          </div>
          <p
            className="flex items-center gap-1.5 text-2xs text-[var(--color-text-secondary)]"
            title="Sentra does not measure planter growth."
          >
            <Sprout size={14} aria-hidden="true" /> <span>Growth: unknown</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <div
            role="group"
            aria-label="Planter timeline view"
            className="inline-flex gap-0.5 rounded-[var(--control-radius)] border border-[var(--color-border)] p-0.5"
          >
            {(
              [
                ["rotation", "Daily rotation", CalendarDays],
                ["visits", "Next visits", Clock3],
              ] as const
            ).map(([value, label, Icon]) => (
              <Button
                key={value}
                type="button"
                variant={view === value ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={view === value}
                onClick={() => setView(value)}
                className="h-7 gap-1.5 px-2 text-xs"
              >
                <Icon size={13} aria-hidden="true" /> {label}
              </Button>
            ))}
          </div>
          {((onAddInterval && emptyLane < 0) ||
            (onAddBlock && !nextPlacement)) && (
            <p className="text-2xs text-[var(--color-text-secondary)]">
              {onAddBlock &&
                !nextPlacement &&
                "No room for another daily block. "}
              {onAddInterval &&
                emptyLane < 0 &&
                "An interval needs an empty lane."}
            </p>
          )}
        </div>
        <div className="min-w-0">
          {!planters.length && (
            <p className="mb-2 text-xs text-[var(--color-text-secondary)]">
              Add a daily block for a set time, or add an interval to repeat
              after each visit.
            </p>
          )}
          {view === "rotation" ? (
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1 text-2xs">
                <span className="font-semibold text-[var(--color-text-primary)]">
                  Daily schedule · UTC
                </span>
                <span className="text-[var(--color-text-secondary)]">
                  A visit is due at block end. Drag a block to move it, or
                  select a card to edit.
                </span>
              </div>
              <div
                className="overflow-x-auto styled-scrollbar"
                role="region"
                aria-label="Planter rotation timeline"
              >
                <div className="min-w-[345px] space-y-1 p-px">
                  <div className="grid grid-cols-[minmax(100px,1fr)_minmax(205px,4fr)] gap-2 px-[9px] text-3xs tabular-nums text-[var(--color-text-muted)]">
                    <span>Lane</span>
                    <div className="relative h-4 border-x border-transparent">
                      {[0, 360, 720, 1080, 1440].map((minute, index) => (
                        <span
                          key={minute}
                          className="absolute whitespace-nowrap"
                          style={{
                            left: rotationPosition(minute),
                            transform:
                              index === 0
                                ? undefined
                                : index === 4
                                  ? "translateX(-100%)"
                                  : "translateX(-50%)",
                          }}
                        >
                          {utcTime(minute)}
                        </span>
                      ))}
                    </div>
                  </div>
                  {PLANTER_LANES.map((lane, index) => {
                    const placement = placements[index];
                    return (
                      <PlanterRotationLane
                        key={lane}
                        lane={lane}
                        jobs={lanes[index]}
                        planters={planters}
                        now={now}
                        disabled={disabled}
                        setupIssues={setupIssues}
                        canAdd={!!placement}
                        onAdd={
                          onAddBlock
                            ? (opener) =>
                                placement && addBlock(placement, opener)
                            : undefined
                        }
                        onEdit={onEdit}
                        onAdjust={onChange ? updateBlock : undefined}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2 py-1">
                <div className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
                  <Clock3
                    size={14}
                    className="text-[var(--accent-color-text)]"
                    aria-hidden="true"
                  />
                  <span aria-live="polite">
                    Local time · {dateLabel(start)} {timeLabel(start)} –{" "}
                    {dateLabel(end)} {timeLabel(end)}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <div
                    className="flex rounded-[var(--control-radius)] border border-[var(--color-border)] p-0.5"
                    role="group"
                    aria-label="Timeline duration"
                  >
                    {([12, 24, 48] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-label={`Show ${value} hours`}
                        aria-pressed={hours === value}
                        onClick={() => {
                          setHours(value);
                          setPage(0);
                        }}
                        className={`rounded px-2 py-1 text-xs ${hours === value ? "bg-[var(--color-surface-hover)] text-[var(--color-text-primary)]" : "text-[var(--color-text-muted)]"}`}
                      >
                        {value}h
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="iconSm"
                    aria-label="Previous timeline window"
                    onClick={() => setPage((value) => value - 1)}
                  >
                    <ChevronLeft size={15} />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      setNow(Date.now());
                      setPage(0);
                    }}
                  >
                    Now
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="iconSm"
                    aria-label="Next timeline window"
                    onClick={() => setPage((value) => value + 1)}
                  >
                    <ChevronRight size={15} />
                  </Button>
                </div>
              </div>
              <p className="px-1 text-2xs text-[var(--color-text-secondary)]">
                One upcoming visit per lane. These are timers, not growth.
              </p>
              <div
                className="overflow-x-auto styled-scrollbar"
                role="region"
                aria-label="Planter routine timeline"
              >
                <div className="min-w-[345px] space-y-1 p-px">
                  <div className="grid grid-cols-[minmax(124px,1fr)_minmax(205px,3fr)] gap-2 px-2.5">
                    <span className="text-3xs uppercase tracking-wide text-[var(--color-text-muted)]">
                      Next in lane
                    </span>
                    <div className="relative h-6 text-3xs tabular-nums text-[var(--color-text-muted)]">
                      {[0, 1, 2, 3, 4].map((tick) => (
                        <time
                          key={tick}
                          dateTime={new Date(
                            start + ((end - start) * tick) / 4,
                          ).toISOString()}
                          className="absolute top-0 whitespace-nowrap"
                          style={{
                            left: `${tick * 25}%`,
                            transform:
                              tick === 0
                                ? undefined
                                : tick === 4
                                  ? "translateX(-100%)"
                                  : "translateX(-50%)",
                          }}
                        >
                          {timeLabel(start + ((end - start) * tick) / 4)}
                        </time>
                      ))}
                    </div>
                  </div>
                  {laneHeads.map((planter, index) => {
                    const lane = lanes[index];
                    const status = planter
                      ? setupIssues.has(planter.id)
                        ? "setup"
                        : planterScheduleStatus(planter, now)
                      : undefined;
                    const visitAt =
                      planter && (status === "due" || status === "scheduled")
                        ? planter.nextDueAt
                        : undefined;
                    const before = visitAt !== undefined && visitAt < start;
                    const after = visitAt !== undefined && visitAt > end;
                    const markerPosition =
                      visitAt === undefined ? 0 : position(visitAt);
                    const label = !planter
                      ? "No routine assigned"
                      : status === "setup"
                        ? "Finish setup to schedule a visit"
                        : status === "disabled"
                          ? "Lane is off · no visit scheduled"
                          : visitAt === undefined
                            ? "Choose a valid visit time"
                            : visitAt === 0
                              ? "Due now"
                              : `${before ? "Earlier: " : after ? "Later: " : ""}${dateLabel(visitAt)} ${timeLabel(visitAt)}`;
                    const name =
                      planter?.name.trim() ||
                      planter?.field ||
                      `Lane ${index + 1}`;
                    return (
                      <div
                        key={index}
                        role="group"
                        className="grid min-h-[86px] grid-cols-[minmax(124px,1fr)_minmax(205px,3fr)] items-center gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2.5 py-1.5"
                        aria-label={`Planter slot ${index + 1}`}
                      >
                        <div className="min-w-0 space-y-1">
                          {planter && onEdit ? (
                            <button
                              key={planter.id}
                              type="button"
                              disabled={disabled}
                              onClick={(event) =>
                                onEdit(planter.id, event.currentTarget)
                              }
                              aria-label={`Edit ${name}`}
                              aria-haspopup="dialog"
                              title={`Edit ${name}`}
                              className="flex w-full min-w-0 items-center gap-1.5 rounded text-left text-xs font-medium hover:text-[var(--accent-color-text)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] disabled:opacity-60"
                            >
                              <PlanterIcon
                                name={planter.name}
                                className="size-7 shrink-0"
                              />
                              <span className="truncate">{name}</span>
                              <Pencil
                                size={11}
                                className="shrink-0 text-[var(--color-text-muted)]"
                                aria-hidden="true"
                              />
                            </button>
                          ) : (
                            <p
                              className="flex min-w-0 items-center gap-1.5 text-xs font-medium"
                              title={name}
                            >
                              {planter && (
                                <PlanterIcon
                                  name={planter.name}
                                  className="size-7 shrink-0"
                                />
                              )}
                              <span className="truncate">{name}</span>
                            </p>
                          )}
                          {planter && status && (
                            <>
                              <p className="truncate text-2xs text-[var(--color-text-muted)]">
                                {planter.field} ·{" "}
                                {planter.rotation
                                  ? `Daily · ${lane.length} ${lane.length === 1 ? "block" : "blocks"}`
                                  : intervalLabel(planter.intervalMinutes)}
                              </p>
                              <div className="flex flex-wrap items-center gap-1">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-3xs ${statusStyles[status]}`}
                                >
                                  {statusLabels[status]}
                                </span>
                                {onChange &&
                                  !planter.rotation &&
                                  planter.enabled &&
                                  status === "scheduled" && (
                                    <button
                                      type="button"
                                      disabled={disabled}
                                      aria-label={`Make ${planter.name || `slot ${index + 1}`} due now`}
                                      className="text-3xs text-[var(--accent-color-text)] hover:underline disabled:opacity-50"
                                      onClick={() => {
                                        const nextDueAt = Date.now();
                                        setNow(nextDueAt);
                                        onChange(
                                          planters.map((current) =>
                                            current.id === planter.id
                                              ? { ...current, nextDueAt }
                                              : current,
                                          ),
                                        );
                                      }}
                                    >
                                      Make due now
                                    </button>
                                  )}
                              </div>
                            </>
                          )}
                        </div>
                        <div className="relative h-12 border-x border-[var(--color-border)]">
                          {[25, 50, 75].map((tick) => (
                            <div
                              key={tick}
                              className="absolute inset-y-0 border-l border-dashed border-[var(--color-border)]"
                              style={{ left: `${tick}%` }}
                            />
                          ))}
                          {nowVisible && (
                            <div
                              className="absolute inset-y-0 border-l border-[var(--accent-color)] opacity-40"
                              style={{ left: `${position(now)}%` }}
                              title="Now"
                            />
                          )}
                          {visitAt !== undefined && planter ? (
                            <button
                              key={planter.id}
                              type="button"
                              disabled={disabled || !onEdit}
                              onClick={(event) =>
                                onEdit?.(planter.id, event.currentTarget)
                              }
                              className="absolute top-2 h-4 w-4 -translate-x-1/2 rounded focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                              style={{ left: `${markerPosition}%` }}
                              aria-label={`Next visit for ${name}: ${visitAt === 0 ? "due now" : fullDate(visitAt)}`}
                              aria-haspopup="dialog"
                            >
                              <div
                                className={`mx-auto h-3 w-3 rounded-full border-2 border-[var(--color-surface)] ${status === "due" ? "bg-amber-500" : "bg-emerald-500"}`}
                              />
                              <span
                                className="absolute top-4 left-1/2 flex whitespace-nowrap text-3xs tabular-nums text-[var(--color-text-secondary)]"
                                style={{
                                  transform:
                                    markerPosition > 70
                                      ? "translateX(-100%)"
                                      : markerPosition > 30
                                        ? "translateX(-50%)"
                                        : undefined,
                                }}
                              >
                                {before && <ChevronLeft size={12} />}
                                {label}
                                {after && <ChevronRight size={12} />}
                              </span>
                            </button>
                          ) : (
                            <p className="absolute inset-0 flex items-center justify-center text-2xs text-[var(--color-text-muted)]">
                              {label}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
