import { ArrowRight, Clock3, Plus, Route, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import CollectionDestinationPicker from "./CollectionDestinationPicker";
import {
  collectionTarget,
  collectionTargetInUse,
  describeCollection,
} from "./collectionSettings";
import { Field, inputClass, Panel } from "./controls";
import { recordedTravelSetup } from "./routeEligibility";
import {
  useSentraRoutePreview,
  type NavigationRouteContext,
} from "./routePreview";
import {
  BUILTIN_COLLECTION_ITEMS,
  type BssProfile,
  type BuiltinCollectionKey,
  type CollectionCategory,
  type CollectionSchedule,
  type MacroProgram,
} from "./types";

const categories: Array<[CollectionCategory, string]> = [
  ["dispenser", "Dispenser"],
  ["bugRun", "Bug run"],
  ["quest", "Quest route"],
  ["buff", "Buff"],
  ["memoryMatch", "Memory match"],
  ["misc", "Miscellaneous"],
];
const builtins = BUILTIN_COLLECTION_ITEMS;
const builtinGroups = Array.from(new Set(builtins.map((item) => item.group)));
const MAX_ROUTINES = 16;
type CollectionStatusFilter = "all" | "enabled" | "due" | "attention" | "off";
const COLLECTION_PACKS: ReadonlyArray<{
  label: string;
  keys: readonly BuiltinCollectionKey[];
}> = [
  {
    label: "+ Dispensers",
    keys: [
      "honeydis",
      "treatdis",
      "blueberrydis",
      "strawberrydis",
      "coconutdis",
      "gluedis",
      "royaljellydis",
    ],
  },
  {
    label: "+ Memory Match",
    keys: ["normalmm", "megamm", "nightmm", "extrememm", "wintermm"],
  },
  {
    label: "+ Passes & Buffs",
    keys: [
      "clock",
      "antpass",
      "robopass",
      "stickerstack",
      "blender",
      "honeystorm",
    ],
  },
  {
    label: "+ Beesmas",
    keys: [
      "stockings",
      "wreath",
      "feast",
      "gingerbread",
      "snowmachine",
      "candles",
      "samovar",
      "lidart",
    ],
  },
];
function localDateTime(date: Date | null) {
  if (!date?.getTime()) return "";
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}T${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

function CollectionApproachPreview({
  target,
  navigation,
}: {
  target: BuiltinCollectionKey;
  navigation?: NavigationRouteContext;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const { route, loading } = useSentraRoutePreview(
    "collect",
    target,
    expanded ? navigation : undefined,
  );
  return (
    <div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 px-2 text-xs"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded((open) => !open)}
      >
        <Route size={13} aria-hidden="true" /> Preview approach
      </Button>
      <div
        id={id}
        hidden={!expanded}
        className="mt-2 space-y-1 rounded-[var(--control-radius)] border border-[var(--color-border)] p-2 text-2xs text-[var(--color-text-secondary)]"
      >
        {navigation?.enabled ? (
          <>
            <p>
              From saved preferred Hive {navigation.hiveSlot}. Outbound only;
              excludes the interaction and return.
            </p>
            <p role="status" className="font-medium tabular-nums">
              {route
                ? `~${route.estimatedSeconds}s estimated travel · ${route.stepCount} route steps${route.usesCannon ? " · Cannon checkpoint" : ""}`
                : loading
                  ? "Estimating approach…"
                  : "Approach preview unavailable."}
            </p>
          </>
        ) : (
          <p>
            Save Automatic travel in Game → Routing to preview this approach.
          </p>
        )}
      </div>
    </div>
  );
}

export default function CollectionRoutes({
  profile,
  programs,
  accountId,
  navigation,
  draft = false,
  onChange,
  onAutomaticTravelSettings,
  onGatherTravelSettings,
  onRecordingTools,
  disabled = false,
}: {
  profile: BssProfile;
  programs: MacroProgram[];
  accountId: string;
  navigation?: NavigationRouteContext;
  draft?: boolean;
  onChange: (profile: BssProfile) => void;
  onAutomaticTravelSettings?: () => void;
  onGatherTravelSettings?: (fieldId: string) => void;
  onRecordingTools?: () => void;
  disabled?: boolean;
}) {
  const collections = profile.collections ?? [];
  const automatic = !!profile.automaticNavigation;
  const usedDestinations = new Set(collections.map(({ builtin }) => builtin));
  const availableDestinations = new Set(
    builtins
      .filter(({ key }) => !usedDestinations.has(key))
      .map(({ key }) => key),
  );
  const canAdd = collections.length < MAX_ROUTINES;
  const [picking, setPicking] = useState(false);
  const [category, setCategory] = useState<CollectionCategory | "all">("all");
  const [statusFilter, setStatusFilter] =
    useState<CollectionStatusFilter>("all");
  const [editing, setEditing] = useState<string | null>(null);
  const editingBuiltin = !!collections.find(({ id }) => id === editing)
    ?.builtin;
  const [now, setNow] = useState(Date.now);
  const ids = useId();
  const pickerId = `${ids}-destinations`;
  const targetSelect = useRef<HTMLSelectElement>(null);
  const categorySelect = useRef<HTMLSelectElement>(null);
  const packsToggle = useRef<HTMLElement>(null);
  const editToggle = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const focusAdd = useRef(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (editing) targetSelect.current?.focus();
    else if (focusAdd.current) {
      focusAdd.current = false;
      addButton.current?.focus();
    }
  }, [editing, editingBuiltin]);
  const closeEditor = () => {
    editToggle.current?.focus();
    setEditing(null);
  };
  const closePicker = () => {
    setPicking(false);
    addButton.current?.focus();
  };

  // Keep owned recordings available for editing even if the saved mode changed.
  const travel = useMemo(
    () => recordedTravelSetup(profile, programs, accountId),
    [profile, programs, accountId],
  );
  const { recordings: routes, cardCount, missingTravel } = travel;
  const firstMissing = missingTravel[0];
  const describe = (job: CollectionSchedule) => {
    const setup = describeCollection(job, collections, automatic, travel);
    return {
      job,
      ...setup,
      due:
        job.enabled &&
        !setup.setupIssue &&
        setup.timerValid &&
        setup.deadline !== null &&
        setup.deadline.getTime() <= now,
    };
  };
  const matchesStatus = ({
    job,
    due,
    setupIssue,
    timerValid,
  }: ReturnType<typeof describe>) => {
    switch (statusFilter) {
      case "all":
        return true;
      case "enabled":
        return job.enabled;
      case "due":
        return due;
      case "attention":
        return !!setupIssue || !timerValid;
      case "off":
        return !job.enabled;
    }
  };
  const summaries = collections
    .filter((job) => category === "all" || job.category === category)
    .map(describe);
  const visibleCollections = summaries.filter(matchesStatus);
  const dueCount = summaries.filter(({ due }) => due).length;
  const attentionCount = summaries.filter(
    ({ setupIssue, timerValid }) => setupIssue || !timerValid,
  ).length;
  const filtered = category !== "all" || statusFilter !== "all";

  const patch = (
    job: CollectionSchedule,
    changes: Partial<CollectionSchedule>,
  ) => {
    const next = { ...job, ...changes };
    if (category !== "all" && next.category !== category) setCategory("all");
    if (!matchesStatus(describe(next))) setStatusFilter("all");
    onChange({
      ...profile,
      collections: collections.map((item) =>
        item.id === job.id ? next : item,
      ),
    });
  };
  const add = (key?: BuiltinCollectionKey) => {
    if (disabled || !canAdd) return;
    const builtin = key ? collectionTarget(key) : undefined;
    if (key && (!builtin || !availableDestinations.has(key))) return;
    const nextCategory =
      builtin?.category ?? (category === "all" ? "dispenser" : category);
    const id = crypto.randomUUID();
    setPicking(false);
    if (category !== "all" && nextCategory !== category) setCategory("all");
    setStatusFilter("all");
    setEditing(id);
    onChange({
      ...profile,
      collections: [
        ...collections,
        {
          id,
          name: builtin?.label ?? `Collection ${collections.length + 1}`,
          category: nextCategory,
          programId: "",
          ...(builtin ? { builtin: builtin.key } : {}),
          intervalMinutes: builtin?.intervalMinutes ?? 60,
          nextDueAt: 0,
          enabled: false,
        },
      ],
    });
  };
  const targetPicker = (
    job: CollectionSchedule,
    selected?: BuiltinCollectionKey,
  ) => (
    <Field label="Collection target">
      <select
        ref={job.builtin ? targetSelect : undefined}
        className={inputClass}
        value={selected ?? ""}
        onChange={(event) => {
          const target = collectionTarget(
            event.target.value as BuiltinCollectionKey,
          );
          if (!target || (target.key === selected && !job.programId)) return;
          patch(job, {
            builtin: target.key,
            programId: "",
            name: target.label,
            category: target.category,
            intervalMinutes: target.intervalMinutes,
            nextDueAt: 0,
            enabled:
              automatic &&
              !!job.builtin &&
              job.enabled &&
              !collectionTargetInUse(collections, target.key, job.id),
          });
        }}
      >
        <option value="" disabled>
          Choose a target
        </option>
        {builtinGroups.map((group) => (
          <optgroup key={group} label={group}>
            {builtins
              .filter((item) => item.group === group)
              .map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );
  const packTargets = (keys: readonly BuiltinCollectionKey[]) =>
    keys.filter((key) => availableDestinations.has(key));
  const addPack = (keys: readonly BuiltinCollectionKey[]) => {
    if (!automatic || collections.length >= MAX_ROUTINES) return;
    const additions: CollectionSchedule[] = packTargets(keys)
      .slice(0, MAX_ROUTINES - collections.length)
      .flatMap((key) => {
        const meta = collectionTarget(key);
        return meta
          ? [
              {
                id: crypto.randomUUID(),
                name: meta.label,
                category: meta.category,
                programId: "",
                builtin: key,
                intervalMinutes: meta.intervalMinutes,
                nextDueAt: 0,
                enabled: true,
              },
            ]
          : [];
      });
    if (additions.length === 0) return;
    // The pack button becomes disabled once it has filled the available slots.
    packsToggle.current?.focus();
    setPicking(false);
    setCategory("all");
    setStatusFilter("all");
    onChange({
      ...profile,
      collections: [...collections, ...additions],
    });
  };
  const extraWaysToAdd = (
    <div
      className={`grid items-start gap-2 ${automatic ? "@min-[34rem]:grid-cols-2" : ""}`}
    >
      <details className="rounded-[var(--control-radius)] border border-[var(--color-border)] px-2.5 text-xs">
        <summary className="cursor-pointer rounded py-2 font-medium text-[var(--color-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]">
          Recorded routines
        </summary>
        {automatic ? (
          <p className="text-[var(--color-text-secondary)]">
            To run a recorded routine, turn off Automatic travel and save in
            Game → Routing.
          </p>
        ) : (
          <section
            aria-label="Recorded travel checklist"
            className="grid min-w-0 gap-2 @min-[34rem]:grid-cols-2"
          >
            <div className="min-w-0 space-y-1 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <h4 className="font-semibold">1. Gather travel</h4>
                <span
                  className={
                    firstMissing ? "text-amber-400" : "text-emerald-400"
                  }
                >
                  {cardCount - missingTravel.length}/{cardCount} cards ready
                </span>
              </div>
              <p className="text-[var(--color-text-secondary)]">
                {firstMissing ? (
                  <>
                    <span className="font-medium text-[var(--color-text-primary)]">
                      {firstMissing.slot}. {firstMissing.field}
                    </span>{" "}
                    needs {firstMissing.need}.
                  </>
                ) : (
                  "Every Gather card has compatible routes to the field and back to the hive."
                )}
              </p>
              {firstMissing && onGatherTravelSettings && (
                <Button
                  type="button"
                  size="sm"
                  variant="link"
                  className="h-7 gap-1.5 px-0 text-xs"
                  onClick={() => onGatherTravelSettings(firstMissing.id)}
                >
                  Gather travel settings{" "}
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              )}
            </div>
            <div className="min-w-0 space-y-1 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <h4 className="font-semibold">2. Hive round trip</h4>
                <span
                  className={
                    routes.length ? "text-emerald-400" : "text-amber-400"
                  }
                >
                  {routes.length
                    ? `${routes.length} available`
                    : "Recording needed"}
                </span>
              </div>
              <p className="text-[var(--color-text-secondary)]">
                {routes.length
                  ? "Choose a recording that starts and ends at your hive when editing a routine."
                  : "Save a trip from your hive and back on this account: one pass at 1×, with all inputs released at the end."}
              </p>
              {onRecordingTools && (
                <Button
                  type="button"
                  size="sm"
                  variant="link"
                  className="h-7 gap-1.5 px-0 text-xs"
                  onClick={onRecordingTools}
                >
                  Open recording tools{" "}
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              )}
            </div>
          </section>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="my-2 h-8 px-2.5 text-xs"
          disabled={!canAdd}
          onClick={() => add()}
        >
          Add recorded routine
        </Button>
      </details>
      {automatic && (
        <details className="rounded-[var(--control-radius)] border border-[var(--color-border)] px-2.5 text-xs">
          <summary
            ref={packsToggle}
            className="cursor-pointer rounded py-2 font-medium text-[var(--color-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Quick packs
          </summary>
          <p className="mb-2 text-[var(--color-text-muted)]">
            Adds enabled routines to your draft with their default intervals, up
            to {MAX_ROUTINES} routines. Save changes to keep them.
          </p>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {COLLECTION_PACKS.map((pack) => (
              <Button
                key={pack.label}
                type="button"
                size="sm"
                variant="outline"
                className="h-8 px-2.5 text-xs"
                disabled={!canAdd || !packTargets(pack.keys).length}
                onClick={() => addPack(pack.keys)}
              >
                {pack.label}
              </Button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
  return (
    <fieldset disabled={disabled} className="@container min-w-0">
      <Panel
        title="Collections"
        description="Collections share one detour per Gather cycle with Planters. Set priority in Settings → Priority. A built-in visit that misses its prompt or post-input check stays due and can retry after five minutes in the same run. Built-in timers track attempts, not rewards."
        actions={
          <>
            {onAutomaticTravelSettings && (
              <Button
                type="button"
                size="sm"
                variant="link"
                className="h-7 gap-1.5 px-0 text-xs"
                onClick={onAutomaticTravelSettings}
              >
                Open Game → Routing <ArrowRight size={13} aria-hidden="true" />
              </Button>
            )}
            <Button
              ref={addButton}
              type="button"
              size="sm"
              className="h-8 gap-1.5 px-2.5 text-xs"
              disabled={!canAdd || !availableDestinations.size}
              aria-expanded={picking}
              aria-controls={picking ? pickerId : undefined}
              onClick={() => (picking ? closePicker() : setPicking(true))}
            >
              <Plus size={14} aria-hidden="true" /> Add routine
            </Button>
          </>
        }
      >
        {picking ? (
          <CollectionDestinationPicker
            id={pickerId}
            available={availableDestinations}
            onChoose={add}
            onCancel={closePicker}
          />
        ) : (
          <div className="flex items-center gap-2.5 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-3 text-xs leading-relaxed">
            <span className="grid size-9 shrink-0 place-items-center rounded-[var(--control-radius)] bg-[var(--accent-color-soft)] text-[var(--accent-color-text)]">
              <Route size={17} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="font-semibold text-[var(--color-text-primary)]">
                {collections.length === 0
                  ? "No collections yet."
                  : "Built-in routes"}
              </p>
              <p className="mt-0.5 text-[var(--color-text-secondary)]">
                {automatic
                  ? "Pick a destination. Sentra supplies the route from your confirmed hive."
                  : "You can add destinations now. Save Automatic travel in Game before enabling them."}
              </p>
            </div>
          </div>
        )}
        {draft && (
          <p
            aria-live="polite"
            className="rounded-[var(--control-radius)] border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-[var(--color-text-secondary)]"
          >
            You’re editing a profile draft. Use <strong>Save changes</strong> at
            the top of Macro to keep it.
          </p>
        )}
        {collections.length > 0 && (
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-b border-[var(--color-border)] pb-2.5">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Category filter">
                <select
                  ref={categorySelect}
                  className={inputClass}
                  value={category}
                  onChange={(event) =>
                    setCategory(event.target.value as typeof category)
                  }
                >
                  <option value="all">All categories</option>
                  {categories.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Show routines">
                <select
                  className={inputClass}
                  value={statusFilter}
                  onChange={(event) =>
                    setStatusFilter(
                      event.target.value as CollectionStatusFilter,
                    )
                  }
                >
                  <option value="all">All routines</option>
                  <option value="enabled">Enabled</option>
                  <option value="due">Timer due ({dueCount})</option>
                  <option value="attention">
                    Needs attention ({attentionCount})
                  </option>
                  <option value="off">Disabled</option>
                </select>
              </Field>
              {filtered && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => {
                    categorySelect.current?.focus();
                    setCategory("all");
                    setStatusFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
            <p
              className="py-2 text-2xs tabular-nums text-[var(--color-text-muted)]"
              aria-live="polite"
            >
              {visibleCollections.length} shown · {collections.length}/
              {MAX_ROUTINES} slots used
            </p>
          </div>
        )}
        {collections.length > 0 && visibleCollections.length === 0 && (
          <p className="py-2 text-center text-xs text-[var(--color-text-muted)]">
            No collections match these filters.
          </p>
        )}
        <div className="space-y-2">
          {visibleCollections.map(
            (
              {
                job,
                builtin,
                recording,
                setupIssue,
                deadline,
                timerValid,
                due,
              },
              index,
            ) => {
              const name = job.name || "Untitled routine";
              const expanded = editing === job.id;
              const titleId = `${ids}-collection-title-${index}`;
              const editorId = `${ids}-collection-editor-${index}`;
              const timerId = `${editorId}-timer`;
              const routeName = builtin?.label ?? recording?.name;
              return (
                <section
                  key={job.id}
                  aria-labelledby={titleId}
                  className="min-w-0 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/55"
                >
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2 @min-[34rem]:grid-cols-[minmax(0,1fr)_minmax(8rem,0.7fr)_auto]">
                    <div className="min-w-0">
                      <h4
                        id={titleId}
                        className="break-words text-xs font-semibold text-[var(--color-text-primary)]"
                      >
                        {name}
                      </h4>
                      <p className="mt-0.5 break-words text-2xs leading-relaxed text-[var(--color-text-muted)]">
                        <span
                          className={
                            setupIssue
                              ? "text-amber-400"
                              : "text-[var(--color-text-secondary)]"
                          }
                        >
                          {setupIssue
                            ? "Needs setup"
                            : builtin
                              ? "Default route"
                              : "Round trip set"}
                        </span>
                        {routeName && routeName !== name && <> · {routeName}</>}
                        {timerValid && <> · Every {job.intervalMinutes} min</>}
                      </p>
                    </div>
                    <div
                      id={timerId}
                      className="order-last col-span-2 flex min-w-0 items-center gap-1.5 text-2xs leading-snug @min-[34rem]:order-none @min-[34rem]:col-span-1"
                    >
                      <Clock3
                        size={13}
                        aria-hidden="true"
                        className="shrink-0 text-[var(--color-text-muted)]"
                      />
                      {setupIssue ? (
                        <span className="text-[var(--color-text-muted)]">
                          {job.enabled ? "Not eligible" : "Off"}
                        </span>
                      ) : !timerValid || !deadline ? (
                        <span className="text-amber-400">
                          Check interval or date
                        </span>
                      ) : !job.enabled ? (
                        <span className="text-[var(--color-text-muted)]">
                          Off
                        </span>
                      ) : due ? (
                        <span className="font-medium text-amber-400">
                          Timer due
                        </span>
                      ) : (
                        <div className="text-[var(--color-text-secondary)]">
                          <span className="block text-[var(--color-text-muted)]">
                            Next eligible
                          </span>
                          <time
                            className="tabular-nums"
                            dateTime={deadline.toISOString()}
                          >
                            {deadline.toLocaleString(undefined, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })}
                          </time>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-end gap-2.5">
                      <label className="flex min-h-8 items-center gap-1.5 text-2xs text-[var(--color-text-secondary)] has-disabled:opacity-60">
                        <input
                          type="checkbox"
                          aria-label={`Enable ${name}`}
                          aria-describedby={
                            setupIssue
                              ? `${editorId}-issue`
                              : !timerValid
                                ? timerId
                                : undefined
                          }
                          className="h-4 w-4 accent-[var(--accent-color)]"
                          checked={job.enabled}
                          disabled={
                            !job.enabled && (!!setupIssue || !timerValid)
                          }
                          onChange={(event) =>
                            patch(job, { enabled: event.target.checked })
                          }
                        />
                        Enabled
                      </label>
                      <Button
                        ref={expanded ? editToggle : undefined}
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 min-w-14 px-2 text-xs"
                        aria-label={`${expanded ? "Done editing" : "Edit"} ${name}`}
                        aria-expanded={expanded}
                        aria-controls={editorId}
                        onClick={() =>
                          expanded ? closeEditor() : setEditing(job.id)
                        }
                      >
                        {expanded ? "Done" : "Edit"}
                      </Button>
                    </div>
                  </div>
                  {setupIssue && (
                    <p
                      id={`${editorId}-issue`}
                      className="px-3 pb-2 text-2xs text-[var(--color-text-secondary)]"
                    >
                      {setupIssue}
                    </p>
                  )}
                  {builtin?.key === "blender" && (
                    <p className="px-3 pb-2 text-2xs text-[var(--color-text-secondary)]">
                      Blender visits attempt one interaction. They don’t select
                      recipes, manage crafting, or verify any items.
                    </p>
                  )}
                  <div
                    id={editorId}
                    hidden={!expanded}
                    onKeyDown={(event) => {
                      if (event.key !== "Escape") return;
                      event.preventDefault();
                      event.stopPropagation();
                      closeEditor();
                    }}
                  >
                    {expanded && (
                      <div className="space-y-3 border-t border-[var(--color-border)] px-3 py-2.5">
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {job.enabled
                            ? "Enabled in this profile."
                            : setupIssue || !timerValid
                              ? "Resolve the setup or timer issue before enabling this routine."
                              : "This routine is off. Review its interval, then check Enabled to schedule visits."}
                        </p>
                        <div className="grid gap-2 @min-[29rem]:grid-cols-2">
                          {job.builtin ? (
                            targetPicker(job, builtin?.key)
                          ) : (
                            <Field label="Recorded hive round trip">
                              <select
                                ref={targetSelect}
                                className={inputClass}
                                value={job.programId}
                                onChange={(event) => {
                                  const programId = event.target.value;
                                  if (job.programId === programId) return;
                                  patch(job, {
                                    programId,
                                    nextDueAt: 0,
                                    enabled:
                                      job.enabled &&
                                      !automatic &&
                                      !!programId &&
                                      !firstMissing,
                                  });
                                }}
                              >
                                <option value="">
                                  Choose a recorded route
                                </option>
                                {!!job.programId && !recording && (
                                  <option value={job.programId} disabled>
                                    Unavailable or incompatible route
                                  </option>
                                )}
                                {routes.map(({ id, name }) => (
                                  <option key={id} value={id}>
                                    {name}
                                  </option>
                                ))}
                              </select>
                            </Field>
                          )}
                          <Field label="Routine name">
                            <input
                              className={inputClass}
                              value={job.name}
                              maxLength={128}
                              onChange={(event) =>
                                patch(job, { name: event.target.value })
                              }
                            />
                          </Field>
                          <Field
                            label={
                              job.builtin
                                ? "Minutes between attempts"
                                : "Cooldown after playback (minutes)"
                            }
                          >
                            <input
                              className={inputClass}
                              type="number"
                              min={job.builtin ? 60 : 1}
                              max={43200}
                              step={1}
                              value={job.intervalMinutes}
                              onChange={(event) =>
                                patch(job, {
                                  intervalMinutes: Number(event.target.value),
                                })
                              }
                            />
                          </Field>
                          <Field label="Next eligible time (local)">
                            <input
                              className={inputClass}
                              type="datetime-local"
                              value={localDateTime(deadline)}
                              onChange={(event) => {
                                const value = event.target.value
                                  ? new Date(event.target.value).getTime()
                                  : 0;
                                if (Number.isFinite(value))
                                  patch(job, { nextDueAt: Math.max(0, value) });
                              }}
                            />
                          </Field>
                          <Field label="Category">
                            <select
                              className={inputClass}
                              value={job.category}
                              onChange={(event) =>
                                patch(job, {
                                  category: event.target
                                    .value as CollectionCategory,
                                })
                              }
                            >
                              {categories.map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <div className="flex flex-wrap items-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 px-2.5 text-xs"
                              onClick={() => patch(job, { nextDueAt: 0 })}
                            >
                              Make due now
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 gap-1.5 px-2 text-xs"
                              aria-label={`Remove ${name}`}
                              onClick={() => {
                                focusAdd.current = true;
                                setEditing(null);
                                onChange({
                                  ...profile,
                                  collections: collections.filter(
                                    ({ id }) => id !== job.id,
                                  ),
                                });
                              }}
                            >
                              <Trash2 size={13} aria-hidden="true" /> Remove
                            </Button>
                          </div>
                        </div>
                        {builtin && (
                          <CollectionApproachPreview
                            key={builtin.key}
                            target={builtin.key}
                            navigation={navigation}
                          />
                        )}
                        {job.builtin ? (
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-2xs text-[var(--color-text-secondary)]">
                            {builtin && (
                              <p className="break-words">
                                Hive → {builtin.label} → return to your hive.
                                Sentra checks the interaction prompt and
                                rechecks hive ownership on return.
                              </p>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="link"
                              className="h-7 px-0 text-xs"
                              onClick={() =>
                                patch(job, {
                                  builtin: undefined,
                                  programId: "",
                                  nextDueAt: 0,
                                  enabled: false,
                                })
                              }
                            >
                              Use a recorded round trip instead
                            </Button>
                          </div>
                        ) : (
                          <>
                            <p className="text-2xs text-[var(--color-text-muted)]">
                              A completed playback advances the cooldown.
                              Stopping or an error leaves the timer unchanged.
                              Sentra checks that inputs are balanced, not that
                              the recording returns to your hive.
                            </p>
                            <details className="rounded-[var(--control-radius)] border border-[var(--color-border)] px-2.5 text-xs">
                              <summary className="cursor-pointer rounded py-2 font-medium text-[var(--color-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]">
                                Switch to a built-in target
                              </summary>
                              <div className="max-w-64 pb-2">
                                {targetPicker(job)}
                              </div>
                            </details>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              );
            },
          )}
        </div>
        {extraWaysToAdd}
      </Panel>
    </fieldset>
  );
}
