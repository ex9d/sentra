import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Camera,
  Check,
  ChevronDown,
  CircleAlert,
  MapPin,
  Trash2,
} from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { Field, inputClass, Panel } from "./controls";
import { TravelEtaBadge } from "./FieldPathPreview";
import type { NavigationRouteContext } from "./routePreview";
import { PlanterIcon, planterType, planterTypes } from "./PlanterIcon";
import {
  blockEnd,
  DAY_MINUTES,
  durationLabel,
  findRotationPlacement,
  isPlanterImage,
  nextRotationVisit,
  PLANTER_LANES,
  planterLanes,
  planterSetupIssue,
  planterTravelIssue,
  rescheduleBlock,
  ROTATION_STEP_MINUTES,
  rotationFits,
  utcTime,
  validPlanterVisitTime,
} from "./planterSettings";
import {
  eligiblePlanterFieldAction,
  recordedTravelSetup,
} from "./routeEligibility";
import {
  BSS_FIELDS,
  type BssProfile,
  type ImageTemplate,
  type MacroProgram,
  type PlanterRotation,
  type PlanterSchedule,
} from "./types";

function localDateTime(timestamp: number) {
  if (!validPlanterVisitTime(timestamp) || timestamp === 0) return "";
  const date = new Date(timestamp);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return Number.isFinite(local.getTime())
    ? local.toISOString().slice(0, 16)
    : "";
}

function EditorStep({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
      <h5 className="flex items-center gap-2 text-xs font-semibold">
        <span
          aria-hidden="true"
          className="grid size-5 shrink-0 place-items-center rounded-full bg-[var(--accent-color)]/12 text-2xs text-[var(--accent-color-text)]"
        >
          {number}
        </span>
        {title}
      </h5>
      {children}
    </div>
  );
}

function RoutinePicker({
  label,
  emptyLabel,
  programId,
  options,
  onChange,
}: {
  label: string;
  emptyLabel: string;
  programId: string;
  options: MacroProgram[];
  onChange: (id: string) => void;
}) {
  return (
    <Field label={label}>
      <select
        className={inputClass}
        value={programId}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{emptyLabel}</option>
        {programId && !options.some(({ id }) => id === programId) && (
          <option value={programId} disabled>
            Recording unavailable
          </option>
        )}
        {options.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}

function PlanterIdentity({
  planter,
  update,
}: {
  planter: PlanterSchedule;
  update: (changes: Partial<PlanterSchedule>) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const typesId = useId();
  const nameHelpId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = planterType(planter.name).id;
  const collapse = () => {
    trigger.current?.focus();
    setExpanded(false);
  };

  return (
    <div
      className="space-y-2"
      onKeyDown={(event) => {
        if (expanded && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          collapse();
        }
      }}
    >
      <div className="grid items-end gap-2 min-[580px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto]">
        <Field label="Planter name">
          <input
            className={inputClass}
            value={planter.name}
            maxLength={128}
            aria-describedby={nameHelpId}
            onChange={(event) => update({ name: event.target.value })}
          />
        </Field>
        <Field label="Planter field">
          <select
            className={inputClass}
            value={planter.field}
            onChange={(event) =>
              update({
                field: event.target.value,
                ...(planter.builtin && { builtin: {}, enabled: false }),
              })
            }
          >
            {!BSS_FIELDS.some((field) => field === planter.field) && (
              <option value={planter.field}>Choose field</option>
            )}
            {BSS_FIELDS.map((field) => (
              <option key={field}>{field}</option>
            ))}
          </select>
        </Field>
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          size="sm"
          className="h-8 justify-between gap-2 text-xs"
          aria-expanded={expanded}
          aria-controls={typesId}
          onClick={() => setExpanded((current) => !current)}
        >
          Choose planter type
          <ChevronDown
            size={14}
            className={expanded ? "rotate-180" : undefined}
            aria-hidden="true"
          />
        </Button>
      </div>
      <p
        id={nameHelpId}
        className="text-2xs text-[var(--color-text-secondary)]"
      >
        Pick a type for its icon, or type a custom name. This labels the visit;
        it doesn’t select an item in Roblox.
      </p>
      <div id={typesId} hidden={!expanded}>
        {expanded && (
          <div
            role="group"
            aria-label="Planter types"
            className="grid grid-cols-2 gap-1.5 min-[520px]:grid-cols-3 sm:grid-cols-4"
          >
            {planterTypes.map(({ id, name }) => (
              <Button
                key={id}
                type="button"
                variant={id === selected ? "secondary" : "outline"}
                size="sm"
                aria-pressed={id === selected}
                className="h-auto min-h-10 min-w-0 justify-start gap-1.5 px-1.5 py-1 text-left text-xs whitespace-normal"
                onClick={() => {
                  if (planter.name !== name) update({ name });
                  collapse();
                }}
              >
                <PlanterIcon name={name} className="size-7 shrink-0" />
                <span className="min-w-0 flex-1">{name}</span>
                {id === selected && (
                  <Check
                    size={12}
                    className="shrink-0 text-[var(--accent-color-text)]"
                    aria-hidden="true"
                  />
                )}
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const rotationTimes = Array.from(
  { length: DAY_MINUTES / ROTATION_STEP_MINUTES },
  (_, index) => index * ROTATION_STEP_MINUTES,
);

function RotationTiming({
  planter,
  block,
  planters,
  active,
  update,
}: {
  planter: PlanterSchedule;
  block: PlanterRotation;
  planters: PlanterSchedule[];
  active: boolean;
  update: (changes: Partial<PlanterSchedule>) => void;
}) {
  const starts = rotationTimes.filter((startMinute) =>
    rotationFits(planters, planter.id, { ...block, startMinute }),
  );
  const durations = rotationTimes
    .map((step) => step + ROTATION_STEP_MINUTES)
    .filter((durationMinutes) =>
      rotationFits(planters, planter.id, { ...block, durationMinutes }),
    );
  const setTiming = (changes: Partial<PlanterRotation>) => {
    const proposed = { ...block, ...changes };
    if (rotationFits(planters, planter.id, proposed))
      update(rescheduleBlock(planter, proposed, Date.now()));
  };
  const next =
    validPlanterVisitTime(planter.nextDueAt) && planter.nextDueAt > 0
      ? new Date(planter.nextDueAt)
      : undefined;
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1.4fr]">
        <Field label="Start (UTC)">
          <select
            className={inputClass}
            value={block.startMinute}
            onChange={(event) =>
              setTiming({ startMinute: Number(event.target.value) })
            }
          >
            {starts.map((minute) => (
              <option key={minute} value={minute}>
                {utcTime(minute)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Block duration">
          <select
            className={inputClass}
            value={block.durationMinutes}
            onChange={(event) =>
              setTiming({ durationMinutes: Number(event.target.value) })
            }
          >
            {durations.map((minutes) => (
              <option key={minutes} value={minutes}>
                {durationLabel(minutes)}
              </option>
            ))}
          </select>
        </Field>
        <div className="min-w-0 rounded-[var(--control-radius)] bg-[var(--color-surface-hover)] px-2 py-1 text-xs">
          <p className="font-medium">
            Visit due at {utcTime(blockEnd(block))} UTC
          </p>
          <p className="mt-0.5 text-2xs text-[var(--color-text-secondary)]">
            {next ? (
              <>
                {active ? "Next visit: " : "Timer when enabled: "}
                <time dateTime={next.toISOString()}>
                  {next.toLocaleString([], {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </time>{" "}
                local
              </>
            ) : (
              "No valid visit time"
            )}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-[var(--color-text-muted)]">
        <p>Repeats daily. The visit is due at the end of the block.</p>
        {validPlanterVisitTime(planter.nextDueAt) &&
          planter.nextDueAt <= Date.now() && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const nextDueAt = nextRotationVisit(block, Date.now());
                if (nextDueAt !== undefined && nextDueAt > planter.nextDueAt)
                  update({ nextDueAt });
              }}
            >
              Skip overdue visit
            </Button>
          )}
      </div>
    </div>
  );
}

export default function PlanterTracks({
  profile,
  selectedId,
  accountId,
  programs,
  templates,
  navigation,
  onChange,
  onCapture,
  onRecorder,
  onTravelSettings,
}: {
  profile: BssProfile;
  selectedId?: string;
  accountId: string;
  programs: MacroProgram[];
  templates: ImageTemplate[];
  navigation?: NavigationRouteContext;
  onChange: (planters: PlanterSchedule[]) => void;
  onCapture?: () => void;
  onRecorder?: () => void;
  onTravelSettings?: (fieldId?: string) => void;
}) {
  const hintId = useId();
  const { planters, automaticNavigation: automatic = false } = profile;
  const images = templates.filter(isPlanterImage);
  const { recordings: recorded, missingTravel } = useMemo(
    () => recordedTravelSetup(profile, programs, accountId),
    [profile, programs, accountId],
  );
  const interactions = recorded.filter((program) =>
    eligiblePlanterFieldAction(program, accountId),
  );
  const lanes = planterLanes(planters);
  const contents = (
    <div className="space-y-2">
      {planters.length === 0 && (
        <p className="text-xs text-[var(--color-text-muted)]">
          Add a daily block or an interval from the Planter schedule.
        </p>
      )}
      {planters.map((planter, index) => {
        if (selectedId && planter.id !== selectedId) return null;
        const lane =
          PLANTER_LANES[lanes.findIndex((lane) => lane.includes(planter))];
        const builtin = planter.builtin;
        const interaction = interactions.find(
          ({ id }) => id === planter.programId,
        );
        const issue = planterSetupIssue(
          planter,
          programs,
          templates,
          accountId,
        );
        const gatherGap = !automatic && !builtin ? missingTravel[0] : undefined;
        const travelIssue = planterTravelIssue(planter, automatic, gatherGap);
        const blocked = !!(issue || travelIssue);
        const update = (changes: Partial<PlanterSchedule>) =>
          onChange(
            planters.map((job) =>
              job.id === planter.id ? { ...job, ...changes } : job,
            ),
          );
        return (
          <section
            key={planter.id}
            aria-label={`Planter ${index + 1} setup`}
            className="min-w-0 space-y-2.5"
          >
            <header className="flex flex-wrap items-center gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2.5 py-2">
              <PlanterIcon name={planter.name} className="size-9 shrink-0" />
              <div className="min-w-0 flex-1">
                <h4
                  className="truncate text-sm font-semibold"
                  title={planter.name}
                >
                  {planter.name.trim() || "Unnamed planter"}
                </h4>
                <p className="text-2xs text-[var(--color-text-secondary)]">
                  {lane ? `Lane ${lane} · ` : ""}
                  {planter.rotation ? "Daily block" : "Repeating interval"}
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs has-disabled:opacity-65">
                <input
                  type="checkbox"
                  className="accent-[var(--accent-color)]"
                  checked={planter.enabled}
                  disabled={!planter.enabled && blocked}
                  onChange={(event) =>
                    update({ enabled: event.target.checked })
                  }
                />
                Enabled
              </label>
              <Button
                type="button"
                variant="ghost"
                size="iconSm"
                aria-label={`Remove planter ${index + 1}`}
                title="Remove this visit from the draft"
                onClick={() =>
                  onChange(planters.filter((job) => job.id !== planter.id))
                }
              >
                <Trash2 size={15} aria-hidden="true" />
              </Button>
            </header>
            {blocked ? (
              <div className="flex items-start gap-2 rounded-[var(--control-radius)] border border-amber-500/30 bg-amber-500/8 px-2.5 py-2 text-xs">
                <CircleAlert
                  size={15}
                  className="mt-px shrink-0 text-amber-500"
                  aria-hidden="true"
                />
                <div className="min-w-0 text-[var(--color-text-secondary)]">
                  <p role="status">
                    <strong className="text-[var(--color-text-primary)]">
                      Needs setup
                    </strong>
                    {" · "}
                    {travelIssue || issue}
                    {travelIssue && issue && <> {issue}</>}
                  </p>
                  {travelIssue && onTravelSettings && (
                    <button
                      type="button"
                      onClick={() => onTravelSettings(gatherGap?.id)}
                      className="mt-0.5 rounded underline underline-offset-2 hover:text-[var(--color-text-primary)]"
                    >
                      Open Game → Routing
                    </button>
                  )}
                </div>
              </div>
            ) : (
              !planter.enabled && (
                <p
                  role="status"
                  className="flex items-center gap-1.5 rounded-[var(--control-radius)] border border-emerald-500/25 bg-emerald-500/8 px-2.5 py-2 text-xs text-[var(--color-text-secondary)]"
                >
                  <Check
                    size={15}
                    className="shrink-0 text-emerald-500"
                    aria-hidden="true"
                  />
                  <span>
                    <strong className="text-[var(--color-text-primary)]">
                      Ready to enable
                    </strong>{" "}
                    · Turn on Enabled to include this visit.
                  </span>
                </p>
              )
            )}
            <EditorStep number={1} title="Planter & field">
              <PlanterIdentity planter={planter} update={update} />
            </EditorStep>
            <EditorStep number={2} title="Travel & interaction">
              {builtin ? (
                <>
                  <div className="space-y-1 rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] px-2.5 py-2 text-2xs text-[var(--color-text-secondary)]">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--color-text-primary)]">
                        <MapPin
                          size={13}
                          className="shrink-0 text-[var(--accent-color-text)]"
                          aria-hidden="true"
                        />
                        Default field route
                      </p>
                      <p>Hive → {planter.field} → reset to owned hive</p>
                      {automatic && navigation?.enabled && (
                        <TravelEtaBadge
                          field={planter.field}
                          navigation={navigation}
                        />
                      )}
                    </div>
                    <p className="break-words">
                      {planter.programId ? (
                        <>
                          <strong>Recorded interaction:</strong>{" "}
                          {interaction?.name ?? "Recording unavailable"}
                        </>
                      ) : (
                        <>
                          <strong>Harvest (E)</strong> · Place the planter at
                          the field’s fixed stop. Sentra doesn’t search the
                          field.
                        </>
                      )}
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(
                      [
                        [
                          "readyImageId",
                          "resultImageId",
                          "Ready image",
                          "Visible before interaction.",
                        ],
                        [
                          "resultImageId",
                          "readyImageId",
                          "Result image",
                          "Visible only after interaction.",
                        ],
                      ] as const
                    ).map(([key, other, label, hint]) => (
                      <div key={key} className="min-w-0 space-y-0.5">
                        <Field label={label}>
                          <select
                            className={inputClass}
                            aria-describedby={`${hintId}-${index}-${key}`}
                            value={
                              images.some(({ id }) => id === builtin[key])
                                ? builtin[key]
                                : ""
                            }
                            onChange={(event) =>
                              update({
                                builtin: {
                                  ...builtin,
                                  [key]:
                                    Number(event.target.value) || undefined,
                                },
                                enabled:
                                  planter.enabled && !!event.target.value,
                              })
                            }
                          >
                            <option value="">
                              {builtin[key]
                                ? "Image unavailable"
                                : images.length
                                  ? "Choose saved image"
                                  : "No saved images"}
                            </option>
                            {images
                              .filter(({ id }) => id !== builtin[other])
                              .map(({ id, name }) => (
                                <option key={id} value={id}>
                                  {name}
                                </option>
                              ))}
                          </select>
                        </Field>
                        <p
                          id={`${hintId}-${index}-${key}`}
                          className="text-2xs text-[var(--color-text-secondary)]"
                        >
                          {hint}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-2xs text-[var(--color-text-secondary)]">
                    <p className="min-w-44 flex-1">
                      Capture two different labels in place (at least 32 × 10
                      px). Sentra won’t click confirmation dialogs.
                    </p>
                    {onCapture && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1.5 text-xs"
                        onClick={onCapture}
                      >
                        <Camera size={13} aria-hidden="true" /> Capture images
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <RoutinePicker
                    label="Recorded planter routine"
                    emptyLabel="Choose routine"
                    programId={planter.programId}
                    options={recorded}
                    onChange={(programId) =>
                      update({
                        programId,
                        ...(!programId && { enabled: false }),
                      })
                    }
                  />
                  <p className="text-2xs text-[var(--color-text-secondary)]">
                    {recorded.length === 0 && (
                      <strong>No eligible recordings. </strong>
                    )}
                    Record one pass at 1×: start at your hive, interact with the
                    planter, and return to the same hive.
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {onRecorder && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={onRecorder}
                      >
                        Open recorder
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-7 px-0 text-xs"
                      onClick={() =>
                        update({
                          builtin: {},
                          field: BSS_FIELDS.some(
                            (field) => field === planter.field,
                          )
                            ? planter.field
                            : BSS_FIELDS[0],
                          programId: "",
                          enabled: false,
                        })
                      }
                    >
                      Use default field route
                    </Button>
                  </div>
                </>
              )}
              {builtin && (
                <details className="rounded-[var(--control-radius)] border border-[var(--color-border)] px-2.5 text-xs">
                  <summary className="cursor-pointer rounded py-1.5 font-medium text-[var(--color-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]">
                    Custom routines (optional)
                  </summary>
                  <div className="space-y-2 pb-2">
                    <RoutinePicker
                      label="Field interaction"
                      emptyLabel="Harvest (E)"
                      programId={planter.programId}
                      options={interactions}
                      onChange={(programId) =>
                        update({ programId, builtin: {}, enabled: false })
                      }
                    />
                    <p className="text-2xs text-[var(--color-text-secondary)]">
                      A short recording can replace Harvest at the same stop. A
                      full hive round trip uses recorded travel instead.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() =>
                        update({
                          builtin: undefined,
                          programId: "",
                          enabled: false,
                        })
                      }
                    >
                      Use a recorded round trip
                    </Button>
                  </div>
                </details>
              )}
            </EditorStep>
            <EditorStep number={3} title="Visit timing">
              {planter.rotation ? (
                <RotationTiming
                  key={planter.id}
                  planter={planter}
                  block={planter.rotation}
                  planters={planters}
                  active={planter.enabled && !blocked}
                  update={update}
                />
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-36">
                    <Field label="Repeat every (minutes)">
                      <input
                        className={inputClass}
                        type="number"
                        min={1}
                        max={43200}
                        value={planter.intervalMinutes}
                        onChange={(event) => {
                          const value = event.target.valueAsNumber;
                          if (
                            Number.isInteger(value) &&
                            value >= 1 &&
                            value <= 43200
                          )
                            update({ intervalMinutes: value });
                        }}
                      />
                    </Field>
                  </div>
                  <Field label="Next visit (local)">
                    <input
                      className={inputClass}
                      type="datetime-local"
                      value={localDateTime(planter.nextDueAt)}
                      onChange={(event) => {
                        const value = new Date(event.target.value).getTime();
                        if (!event.target.value) update({ nextDueAt: 0 });
                        else if (Number.isFinite(value) && value >= 0)
                          update({ nextDueAt: value });
                      }}
                    />
                  </Field>
                  <Button
                    type="button"
                    size="sm"
                    variant={planter.nextDueAt === 0 ? "secondary" : "outline"}
                    aria-pressed={planter.nextDueAt === 0}
                    onClick={() => update({ nextDueAt: 0 })}
                  >
                    Due now
                  </Button>
                  {lane && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const now = Date.now();
                        const block = findRotationPlacement([], lane, now);
                        if (block) update(rescheduleBlock(planter, block, now));
                      }}
                    >
                      Convert to daily block
                    </Button>
                  )}
                </div>
              )}
              <p className="text-2xs text-[var(--color-text-secondary)]">
                <strong>Growth: unknown</strong> · Timers schedule visits, not
                growth.
              </p>
            </EditorStep>
          </section>
        );
      })}
    </div>
  );
  return selectedId ? (
    contents
  ) : (
    <Panel title="Planter setup">{contents}</Panel>
  );
}
