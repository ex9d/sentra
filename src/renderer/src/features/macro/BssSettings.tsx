import { useMemo, useState } from "react";
import GatherFields from "./GatherFields";
import {
  LEGACY_GATHER_FIELD,
  profileForGatherField,
  updateGatherField,
} from "./gatherFieldSettings";
import FieldPositionPicker from "./FieldPositionPicker";
import FieldPathPreview, { TravelEtaBadge } from "./FieldPathPreview";
import PlanterTracks from "./PlanterTracks";
import PatternLibrary from "./PatternLibrary";
import ScriptPatternPreview from "./ScriptPatternPreview";
import { eligibleCalibratedRoute } from "./routeEligibility";
import type { NavigationRouteContext } from "./routePreview";
import { Button } from "@renderer/components/UI/buttons/Button";
import { moveNavigationFocus } from "@renderer/components/UI/navigation/navigationKeys";
import {
  BookOpen,
  Compass,
  ChevronRight,
  Flower2,
  Infinity as InfinityIcon,
  ListOrdered,
  Plus,
  Settings2,
  Trash2,
  Zap,
} from "lucide-react";
import {
  BSS_FIELDS,
  FIELD_OFFSET_STUDS,
  type BssProfile,
  type ImageTemplate,
  type MacroProgram,
} from "./types";
import { Field, Help, inputClass, Panel } from "./controls";
import { macroNavFocus } from "./MacroWorkspaceNavigation";

const fieldPanelSummary = `flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-[var(--content-radius)] px-2.5 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] ${macroNavFocus} [&::-webkit-details-marker]:hidden`;

function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled = false,
  ariaLabel,
  inline = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  ariaLabel?: string;
  inline?: boolean;
}) {
  const input = (
    <input
      className={inputClass}
      aria-label={ariaLabel ?? label}
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
  return inline ? (
    <label className="flex min-w-0 items-center justify-between gap-1.5 rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] pl-2 text-xs text-[var(--color-text-secondary)]">
      <span>{label}</span>
      <span className="w-16 min-w-0">{input}</span>
    </label>
  ) : (
    <Field label={label}>{input}</Field>
  );
}
function Toggle({
  label,
  checked,
  onChange,
  disabled,
  title,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label
      title={title}
      className="flex min-h-8 items-center justify-between gap-2 text-xs has-disabled:opacity-60"
    >
      <span>{label}</span>
      <input
        className="h-4 w-4 shrink-0 accent-[var(--accent-color)]"
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

function RecordedTravelField({
  label,
  emptyLabel,
  programId,
  programs,
  onChange,
}: {
  label: string;
  emptyLabel: string;
  programId?: string;
  programs: MacroProgram[];
  onChange: (programId: string | undefined) => void;
}) {
  const unavailable =
    !!programId && !programs.some(({ id }) => id === programId);
  return (
    <Field label={label}>
      <select
        className={`${inputClass} aria-invalid:border-amber-500/50`}
        value={programId ?? ""}
        aria-invalid={unavailable || undefined}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        <option value="">{emptyLabel}</option>
        {unavailable && (
          <option value={programId} disabled>
            Unavailable recording
          </option>
        )}
        {programs.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}

export default function BssSettings({
  profile: baseProfile,
  onChange: onProfileChange,
  programs,
  templates,
  disabled,
  accountId = "",
  section = "gather",
  settingsPanel = "all",
  selectedFieldId,
  onSelectField,
  recordedTravelHeadingRef,
  navigationInfo,
  onCapture,
  onTravelSettings,
}: {
  accountId?: string;
  profile: BssProfile;
  onChange: (profile: BssProfile) => void;
  programs: MacroProgram[];
  templates: ImageTemplate[];
  disabled: boolean;
  section?: "gather" | "collect" | "planters" | "settings";
  settingsPanel?: "all" | "navigation" | "backpack";
  selectedFieldId?: string;
  onSelectField?: (id: string) => void;
  recordedTravelHeadingRef?: (node: HTMLHeadingElement | null) => void;
  navigationInfo?: NavigationRouteContext;
  onCapture?: () => void;
  onTravelSettings?: (fieldId?: string) => void;
}) {
  const [tab, setTab] = useState<"size" | "align" | "misc">("size");
  const [gatherView, setGatherView] = useState<
    "fields" | "boosts" | "settings"
  >("fields");
  const [localFieldId, setLocalFieldId] = useState<string>();
  const selectField = onSelectField ?? setLocalFieldId;
  const selectedField =
    baseProfile.fieldRotation?.find(
      (field) => field.id === (selectedFieldId ?? localFieldId),
    ) ?? baseProfile.fieldRotation?.[0];
  const fieldId = selectedField?.id ?? LEGACY_GATHER_FIELD;
  const profile = useMemo(
    () =>
      selectedField
        ? profileForGatherField(baseProfile, selectedField)
        : baseProfile,
    [baseProfile, selectedField],
  );
  const onChange = (next: BssProfile) =>
    onProfileChange(updateGatherField(baseProfile, fieldId, next));
  const patch = (changes: Partial<BssProfile>) =>
    onChange({ ...profile, ...changes });
  const movement = profile.movement;
  const automatic = !!baseProfile.automaticNavigation;
  const eligiblePrograms = useMemo(
    () =>
      automatic || section === "planters" || section === "collect"
        ? []
        : programs.filter((program) =>
            eligibleCalibratedRoute(program, accountId),
          ),
    [accountId, automatic, programs, section],
  );
  if (section === "planters") {
    return (
      <fieldset disabled={disabled} className="min-w-0">
        <PlanterTracks
          profile={baseProfile}
          programs={programs}
          templates={templates}
          accountId={accountId}
          navigation={navigationInfo}
          onChange={(planters) => onProfileChange({ ...baseProfile, planters })}
          onCapture={onCapture}
          onTravelSettings={onTravelSettings}
        />
      </fieldset>
    );
  }
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <div className="min-w-0 space-y-2">
        {section === "gather" && (
          <nav
            aria-label="Gather workspace"
            className="flex flex-wrap items-center gap-1 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-1"
            onKeyDown={moveNavigationFocus}
          >
            {(
              [
                ["fields", "Fields", ListOrdered],
                ["boosts", "Boosts", Zap],
                ["settings", "Gather settings", Settings2],
              ] as const
            ).map(([id, label, Icon]) => (
              <Button
                key={id}
                type="button"
                size="sm"
                variant={gatherView === id ? "secondary" : "ghost"}
                className="gap-1.5 text-xs"
                aria-pressed={gatherView === id}
                onClick={() => setGatherView(id)}
              >
                <Icon size={15} aria-hidden="true" />
                {label}
              </Button>
            ))}
          </nav>
        )}
        <div className="min-w-0 space-y-3">
          {section === "gather" &&
            gatherView !== "fields" &&
            !!baseProfile.fieldRotation?.length && (
              <Field label="Selected gather field">
                <select
                  className={inputClass}
                  value={fieldId}
                  onChange={(event) => selectField(event.target.value)}
                >
                  {baseProfile.fieldRotation.map((field, index) => (
                    <option key={field.id} value={field.id}>
                      {index + 1} · {field.field}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          {((section === "gather" && gatherView === "fields") ||
            section === "settings" ||
            (section === "collect" && !!baseProfile.fieldRotation?.length)) && (
            <GatherFields
              profile={baseProfile}
              selectedId={fieldId}
              onSelect={selectField}
              onChange={onProfileChange}
              disabled={disabled}
              selectionOnly={section === "collect"}
              renderEditor={
                section === "gather"
                  ? () => (
                      <>
                        <div
                          role="region"
                          aria-label={`Gather field editor: ${profile.field}`}
                          className="@container min-w-0"
                        >
                          <div className="grid items-start gap-2 border-b border-[var(--color-border)] p-2 @min-[420px]:grid-cols-[minmax(115px,0.8fr)_minmax(0,1fr)_minmax(0,1.2fr)]">
                            <div className="flex items-end gap-2">
                              <div className="min-w-0 flex-1">
                                <NumberField
                                  label="Time (min)"
                                  ariaLabel="Gather time (minutes)"
                                  value={profile.gatherSeconds / 60}
                                  min={1 / 60}
                                  max={60}
                                  step={0.25}
                                  onChange={(value) =>
                                    patch({
                                      gatherSeconds: Math.round(value * 60),
                                    })
                                  }
                                />
                              </div>
                              <Button
                                type="button"
                                variant={
                                  profile.loops === 0 ? "default" : "outline"
                                }
                                size="iconSm"
                                className="mb-0.5"
                                aria-label="Continuous gathering"
                                title="Continuous gathering"
                                aria-pressed={profile.loops === 0}
                                onClick={() =>
                                  patch({
                                    loops: profile.loops === 0 ? 1 : 0,
                                  })
                                }
                              >
                                <InfinityIcon size={18} />
                              </Button>
                            </div>
                            <Field label="Pattern">
                              <select
                                aria-label="Gathering pattern"
                                className={inputClass}
                                value={profile.pattern}
                                onChange={(event) =>
                                  patch({
                                    pattern: event.target
                                      .value as BssProfile["pattern"],
                                  })
                                }
                              >
                                <option value="rectangle">Rectangle</option>
                                <option value="snake">Snake</option>
                                <option value="stationary">Stationary</option>
                                {profile.scriptPattern && (
                                  <option value="script">
                                    {profile.scriptPattern.name}
                                  </option>
                                )}
                              </select>
                            </Field>
                            <Field label="Field">
                              <select
                                aria-label="Gathering field"
                                className={inputClass}
                                value={profile.field}
                                onChange={(event) =>
                                  patch({ field: event.target.value })
                                }
                              >
                                {BSS_FIELDS.map((field) => (
                                  <option key={field}>{field}</option>
                                ))}
                              </select>
                            </Field>
                          </div>
                          <div className="space-y-2 p-2">
                            <div
                              role="group"
                              aria-label="Gather input"
                              className="grid grid-cols-2 gap-2 @min-[520px]:max-w-96"
                            >
                              <div className="rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] px-2">
                                <Toggle
                                  label="Click equipped tool"
                                  title="Repeat left clicks only while gathering"
                                  checked={profile.toolClicks ?? true}
                                  onChange={(toolClicks) =>
                                    patch({ toolClicks })
                                  }
                                />
                              </div>
                              <div className="rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] px-2">
                                <div className="flex items-center gap-2">
                                  <div className="min-w-0 flex-1">
                                    <Toggle
                                      label="Shift Lock"
                                      checked={profile.gatherShiftLock ?? false}
                                      disabled={!automatic}
                                      onChange={(gatherShiftLock) =>
                                        patch({ gatherShiftLock })
                                      }
                                    />
                                  </div>
                                  <Help label="Shift Lock">
                                    Enable Shift Lock Switch in Roblox settings.
                                    With Automatic travel, Sentra checks Shift
                                    Lock before gathering and again before
                                    returning.
                                  </Help>
                                </div>
                                {!automatic && (
                                  <div className="pb-1.5 text-2xs text-[var(--color-text-secondary)]">
                                    <p>Requires Automatic travel</p>
                                    {onTravelSettings && (
                                      <button
                                        type="button"
                                        aria-label="Automatic travel settings"
                                        className="rounded text-[var(--accent-color-text)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                        onClick={() => onTravelSettings()}
                                      >
                                        Open routing settings
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="grid grid-cols-2 items-center gap-2 @min-[520px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(192px,1.45fr)]">
                              <button
                                type="button"
                                onClick={() => setGatherView("settings")}
                                className="min-w-0 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2 py-1 text-left hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                              >
                                <span className="block text-3xs text-[var(--color-text-muted)]">
                                  Backpack return
                                </span>
                                <span className="block truncate text-xs">
                                  {profile.backpackTemplateId
                                    ? (templates.find(
                                        ({ id }) =>
                                          id === profile.backpackTemplateId,
                                      )?.name ?? "Image unavailable")
                                    : "Timed only"}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setGatherView("settings")}
                                className="min-w-0 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2 py-1 text-left hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                              >
                                <span className="block text-3xs text-[var(--color-text-muted)]">
                                  Return method
                                </span>
                                <span className="block truncate text-xs">
                                  {profile.automaticNavigation
                                    ? "Built-in hive path"
                                    : profile.returnProgramId
                                      ? "Recorded to hive"
                                      : "Stay in field"}
                                </span>
                              </button>
                              <div className="col-span-2 flex min-w-0 items-center gap-1 @min-[520px]:col-span-1">
                                <div
                                  role="group"
                                  className="flex min-w-0 flex-1 flex-wrap rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] p-0.5"
                                  aria-label="Field options"
                                  onKeyDown={moveNavigationFocus}
                                >
                                  {(
                                    [
                                      {
                                        id: "size",
                                        label: "Pattern size",
                                        text: "Size",
                                        icon: Flower2,
                                      },
                                      {
                                        id: "align",
                                        label: "Pattern alignment",
                                        text: "Align",
                                        icon: Compass,
                                      },
                                      {
                                        id: "misc",
                                        label: "Gather options",
                                        text: "Options",
                                        icon: Settings2,
                                      },
                                    ] as const
                                  ).map(({ id, label, text, icon: Icon }) => (
                                    <button
                                      type="button"
                                      key={id}
                                      onClick={() => setTab(id)}
                                      aria-label={label}
                                      aria-pressed={tab === id}
                                      className={`flex min-h-7 flex-1 items-center justify-center gap-1 rounded px-1.5 text-xs ${macroNavFocus} ${tab === id ? "bg-[var(--color-surface-hover)] text-[var(--color-text-primary)]" : "text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]"}`}
                                    >
                                      <Icon size={13} aria-hidden="true" />
                                      {text}
                                    </button>
                                  ))}
                                </div>
                                <Help label="Field settings">
                                  The preview shows configured movement, not
                                  your live position. Return uses{" "}
                                  {profile.backpackTemplateId
                                    ? (templates.find(
                                        (item) =>
                                          item.id ===
                                          profile.backpackTemplateId,
                                      )?.name ?? "the backpack image")
                                    : "the gather duration"}
                                  .
                                  {profile.convertSeconds > 0 &&
                                    ` Hive conversion: ${profile.convertSeconds}s.`}{" "}
                                  Zero cycles runs continuously.
                                </Help>
                              </div>
                            </div>
                            <div
                              className={`grid grid-cols-2 gap-2 ${tab === "size" ? "@min-[520px]:grid-cols-4" : ""}`}
                            >
                              {tab === "size" && (
                                <>
                                  <NumberField
                                    inline
                                    label="Length"
                                    value={profile.patternLength ?? 1}
                                    min={
                                      profile.pattern === "script" ? 0.1 : 0.25
                                    }
                                    max={
                                      profile.pattern === "script" ? 100 : 10
                                    }
                                    step={0.25}
                                    onChange={(value) =>
                                      patch({ patternLength: value })
                                    }
                                  />
                                  <NumberField
                                    inline
                                    label="Width"
                                    value={profile.patternWidth ?? 1}
                                    min={
                                      profile.pattern === "script" ? 0.1 : 0.25
                                    }
                                    max={
                                      profile.pattern === "script" ? 100 : 10
                                    }
                                    step={0.25}
                                    onChange={(value) =>
                                      patch({ patternWidth: value })
                                    }
                                  />
                                  <NumberField
                                    inline
                                    label="Repeats"
                                    ariaLabel="Pattern repetitions"
                                    value={profile.patternRepetitions ?? 1}
                                    min={1}
                                    max={
                                      profile.pattern === "script" ? 1000 : 20
                                    }
                                    onChange={(value) =>
                                      patch({ patternRepetitions: value })
                                    }
                                  />
                                  {profile.pattern === "snake" && (
                                    <NumberField
                                      inline
                                      label="Rows"
                                      ariaLabel="Snake rows"
                                      value={profile.rows}
                                      min={1}
                                      max={20}
                                      onChange={(value) =>
                                        patch({ rows: value })
                                      }
                                    />
                                  )}
                                </>
                              )}
                              {tab === "align" && (
                                <>
                                  {profile.pattern !== "script" && (
                                    <Field label="Direction">
                                      <select
                                        aria-label="Pattern direction"
                                        className={inputClass}
                                        value={profile.patternRotation ?? 0}
                                        disabled={
                                          profile.pattern === "stationary"
                                        }
                                        onChange={(event) =>
                                          patch({
                                            patternRotation: Number(
                                              event.target.value,
                                            ) as 0 | 90 | 180 | 270,
                                          })
                                        }
                                      >
                                        {[0, 90, 180, 270].map((rotation) => (
                                          <option
                                            key={rotation}
                                            value={rotation}
                                          >
                                            {rotation}°
                                          </option>
                                        ))}
                                      </select>
                                    </Field>
                                  )}
                                  {profile.pattern === "script" && (
                                    <>
                                      <NumberField
                                        label="Alignment (studs)"
                                        ariaLabel="Alignment distance (studs)"
                                        value={profile.scriptAlignment ?? 0}
                                        min={-200}
                                        max={200}
                                        step={0.25}
                                        onChange={(value) =>
                                          patch({ scriptAlignment: value })
                                        }
                                      />
                                      <NumberField
                                        label="Camera (0–7)"
                                        ariaLabel="Starting camera direction (0–7)"
                                        value={profile.scriptStartYaw ?? 0}
                                        min={0}
                                        max={7}
                                        onChange={(value) =>
                                          patch({ scriptStartYaw: value })
                                        }
                                      />
                                      <Toggle
                                        label="High alignment"
                                        checked={
                                          profile.scriptHighAlignment ?? false
                                        }
                                        onChange={(value) =>
                                          patch({
                                            scriptHighAlignment: value,
                                          })
                                        }
                                      />
                                    </>
                                  )}
                                </>
                              )}
                              {tab === "misc" && (
                                <>
                                  {profile.pattern !== "script" && (
                                    <Toggle
                                      label="Mirror pattern"
                                      checked={profile.patternInvert ?? false}
                                      onChange={(checked) =>
                                        patch({ patternInvert: checked })
                                      }
                                    />
                                  )}
                                  {profile.pattern === "script" && (
                                    <Toggle
                                      label="Script camera turns"
                                      checked={profile.scriptCameraTaps ?? true}
                                      onChange={(value) =>
                                        patch({ scriptCameraTaps: value })
                                      }
                                    />
                                  )}

                                  <NumberField
                                    label={
                                      (baseProfile.fieldRotation?.length ?? 0) >
                                      1
                                        ? "Rounds"
                                        : "Cycles"
                                    }
                                    ariaLabel={
                                      (baseProfile.fieldRotation?.length ?? 0) >
                                      1
                                        ? "Field rounds (0 = continuous)"
                                        : "Gathering cycles (0 = continuous)"
                                    }
                                    value={profile.loops}
                                    min={0}
                                    max={100000}
                                    onChange={(value) =>
                                      patch({ loops: value })
                                    }
                                  />
                                  <NumberField
                                    label="Minimum gather (s)"
                                    ariaLabel="Minimum before return (seconds)"
                                    value={profile.minimumGatherSeconds ?? 0}
                                    min={0}
                                    max={profile.gatherSeconds}
                                    onChange={(value) =>
                                      patch({ minimumGatherSeconds: value })
                                    }
                                  />
                                  {profile.pattern !== "script" && (
                                    <details className="col-span-2 rounded-[var(--control-radius)] border border-[var(--color-border)] px-2.5 py-2">
                                      <summary className="cursor-pointer text-xs text-[var(--color-text-muted)]">
                                        Advanced size
                                      </summary>
                                      <div className="mt-2 max-w-48">
                                        <NumberField
                                          label="Base distance (studs)"
                                          ariaLabel="Distance (studs)"
                                          value={movement?.legStuds ?? 8}
                                          min={0.25}
                                          max={200}
                                          step={0.25}
                                          onChange={(value) =>
                                            patch({
                                              movement: {
                                                speedStudsPerSecond:
                                                  movement?.speedStudsPerSecond ??
                                                  32,
                                                keyDelayMs:
                                                  movement?.keyDelayMs ?? 50,
                                                legStuds: value,
                                              },
                                            })
                                          }
                                        />
                                      </div>
                                    </details>
                                  )}
                                  <div
                                    role="group"
                                    aria-label="Gather time presets"
                                    className="col-span-2 flex flex-wrap items-center gap-1.5"
                                  >
                                    <span className="text-xs text-[var(--color-text-secondary)]">
                                      Time presets
                                    </span>
                                    {[5, 10, 15, 30].map((minutes) => (
                                      <Button
                                        key={minutes}
                                        type="button"
                                        size="sm"
                                        variant={
                                          profile.gatherSeconds === minutes * 60
                                            ? "secondary"
                                            : "outline"
                                        }
                                        aria-pressed={
                                          profile.gatherSeconds === minutes * 60
                                        }
                                        onClick={() =>
                                          patch({ gatherSeconds: minutes * 60 })
                                        }
                                      >
                                        {minutes}m
                                      </Button>
                                    ))}
                                  </div>
                                </>
                              )}
                            </div>
                            <div className="grid items-start gap-2 @min-[420px]:grid-cols-2">
                              <details className="group min-w-0 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 open:col-span-full">
                                <summary
                                  aria-label="Pattern library"
                                  className={fieldPanelSummary}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <BookOpen
                                      size={14}
                                      className="shrink-0 text-[var(--accent-color-text)]"
                                      aria-hidden="true"
                                    />
                                    <span className="shrink-0">
                                      Pattern library
                                    </span>
                                    <span className="truncate rounded-full bg-[var(--color-surface)] px-2 py-0.5 text-3xs font-normal text-[var(--color-text-muted)]">
                                      {profile.pattern === "script" &&
                                      profile.scriptPattern
                                        ? profile.scriptPattern.name
                                        : profile.pattern}
                                    </span>
                                  </span>
                                  <ChevronRight
                                    size={13}
                                    className="shrink-0 transition-transform group-open:rotate-90"
                                    aria-hidden="true"
                                  />
                                </summary>
                                <div className="border-t border-[var(--color-border)] p-2">
                                  <PatternLibrary
                                    key={selectedField?.id ?? "legacy"}
                                    profile={profile}
                                    onChange={onChange}
                                    disabled={disabled}
                                  />
                                </div>
                              </details>
                              <details className="group min-w-0 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 open:max-w-64">
                                <summary className={fieldPanelSummary}>
                                  <span className="flex items-center gap-2">
                                    <Compass
                                      size={14}
                                      className="shrink-0 text-[var(--accent-color-text)]"
                                      aria-hidden="true"
                                    />{" "}
                                    Route preview
                                  </span>
                                  <ChevronRight
                                    size={13}
                                    className="shrink-0 transition-transform group-open:rotate-90"
                                    aria-hidden="true"
                                  />
                                </summary>
                                <div className="border-t border-[var(--color-border)] p-2">
                                  {profile.pattern === "script" ? (
                                    <div className="space-y-1.5">
                                      <ScriptPatternPreview
                                        key={selectedField?.id ?? "legacy"}
                                        profile={profile}
                                        disabled={disabled}
                                      />
                                      <TravelEtaBadge
                                        field={profile.field}
                                        navigation={navigationInfo}
                                      />
                                    </div>
                                  ) : (
                                    <FieldPathPreview
                                      key={selectedField?.id ?? "legacy"}
                                      profile={profile}
                                      onChange={patch}
                                      disabled={disabled}
                                      navigation={navigationInfo}
                                    />
                                  )}
                                </div>
                              </details>
                            </div>
                            <FieldPositionPicker
                              position={profile.fieldPosition ?? "center"}
                              distance={
                                profile.fieldOffsetStuds ??
                                FIELD_OFFSET_STUDS.default
                              }
                              unavailable={
                                !navigationInfo
                                  ? "Save Automatic travel in Game → Routing to use offsets."
                                  : !navigationInfo.enabled
                                    ? "Recorded travel keeps its saved starting point. Enable Automatic travel in Game → Routing to use offsets."
                                    : profile.pattern === "script"
                                      ? "Lua patterns keep their own alignment. Choose Rectangle, Snake, or Stationary to use an offset."
                                      : undefined
                              }
                              onPosition={(fieldPosition) =>
                                patch({ fieldPosition })
                              }
                              onDistance={(fieldOffsetStuds) =>
                                patch({ fieldOffsetStuds })
                              }
                            />
                          </div>
                        </div>
                      </>
                    )
                  : undefined
              }
            />
          )}
          {(section === "collect" ||
            (section === "gather" && gatherView === "boosts")) && (
            <Panel
              title="Hotbar consumables"
              description="Use assigned hotbar items while gathering. Each timer runs at a completed pattern boundary."
            >
              {(profile.consumables ?? []).map((item, index) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-end gap-3 rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] p-3"
                >
                  <label className="flex h-9 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="accent-[var(--accent-color)]"
                      checked={item.enabled}
                      onChange={(event) =>
                        patch({
                          consumables: profile.consumables?.map((current) =>
                            current.id === item.id
                              ? { ...current, enabled: event.target.checked }
                              : current,
                          ),
                        })
                      }
                    />
                    Item {index + 1}
                  </label>
                  <div className="min-w-32 flex-1">
                    <Field label="Hotbar slot">
                      <select
                        className={inputClass}
                        value={item.slot}
                        onChange={(event) =>
                          patch({
                            consumables: profile.consumables?.map((current) =>
                              current.id === item.id
                                ? {
                                    ...current,
                                    slot: Number(event.target.value),
                                  }
                                : current,
                            ),
                          })
                        }
                      >
                        {Array.from({ length: 9 }, (_, slot) => (
                          <option key={slot + 1} value={slot + 1}>
                            Slot {slot + 1}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="min-w-40 flex-1">
                    <NumberField
                      label="Use every (seconds)"
                      value={item.intervalSeconds}
                      min={1}
                      max={86400}
                      onChange={(value) =>
                        patch({
                          consumables: profile.consumables?.map((current) =>
                            current.id === item.id
                              ? { ...current, intervalSeconds: value }
                              : current,
                          ),
                        })
                      }
                    />
                    <div className="mt-1 flex flex-wrap gap-1">
                      {[
                        ["1m", 60],
                        ["5m", 300],
                        ["10m", 600],
                        ["15m", 900],
                        ["30m", 1800],
                      ].map(([label, secs]) => (
                        <button
                          key={label}
                          type="button"
                          onClick={() =>
                            patch({
                              consumables: profile.consumables?.map(
                                (current) =>
                                  current.id === item.id
                                    ? {
                                        ...current,
                                        intervalSeconds: Number(secs),
                                      }
                                    : current,
                              ),
                            })
                          }
                          className="rounded border border-[var(--color-border)] px-1.5 py-0.5 text-3xs text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="iconSm"
                    aria-label={`Remove consumable ${index + 1}`}
                    onClick={() =>
                      patch({
                        consumables: profile.consumables?.filter(
                          (current) => current.id !== item.id,
                        ),
                      })
                    }
                  >
                    <Trash2 size={15} />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={(profile.consumables?.length ?? 0) >= 8}
                onClick={() =>
                  patch({
                    consumables: [
                      ...(profile.consumables ?? []),
                      {
                        id: crypto.randomUUID(),
                        slot: 1,
                        intervalSeconds: 300,
                        enabled: false,
                      },
                    ],
                  })
                }
              >
                <Plus size={14} className="mr-1.5" />
                Add hotbar item
              </Button>
            </Panel>
          )}
          {(section === "settings" ||
            (section === "gather" && gatherView === "settings")) && (
            <>
              {(section === "gather" || settingsPanel !== "backpack") && (
                <Panel
                  title="Navigation and conversion"
                  description={
                    profile.automaticNavigation
                      ? "Automatic travel claims a hive and runs the field trip. Conversion waits for the game prompt. Use built-in planter and collection paths with automatic travel. Change travel mode in Game settings."
                      : "Match each route’s endpoint to the next starting position at the hive or field. To gather in place, leave the hive-to-field route empty and position your character in the field first."
                  }
                >
                  {profile.automaticNavigation ? (
                    <div className="max-w-sm space-y-2">
                      <NumberField
                        label="Conversion timeout (seconds, 0 uses 120)"
                        value={profile.convertSeconds}
                        min={0}
                        max={600}
                        onChange={(value) => patch({ convertSeconds: value })}
                      />
                      <div className="flex flex-wrap gap-1">
                        {[
                          ["Default (120s)", 0],
                          ["60s", 60],
                          ["90s", 90],
                          ["180s", 180],
                          ["300s", 300],
                        ].map(([label, secs]) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() =>
                              patch({ convertSeconds: Number(secs) })
                            }
                            className="rounded border border-[var(--color-border)] px-2 py-0.5 text-3xs text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="@container space-y-2.5">
                      <div className="rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] px-2.5 py-2 text-xs">
                        <h4
                          ref={recordedTravelHeadingRef}
                          tabIndex={-1}
                          className="scroll-mt-4 font-medium"
                        >
                          Recorded travel for {profile.field}
                        </h4>
                        <p className="mt-0.5 text-[var(--color-text-secondary)]">
                          Use one pass at 1× and release all inputs by the end.
                          Recorded Planters and Collections need both directions
                          on every Gather card.
                        </p>
                      </div>
                      <div className="grid min-w-0 items-end gap-3 @min-[28rem]:grid-cols-2 @min-[42rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
                        <RecordedTravelField
                          label="Hive-to-field route"
                          emptyLabel="Start in current field"
                          programId={profile.routeProgramId}
                          programs={eligiblePrograms}
                          onChange={(routeProgramId) =>
                            patch({ routeProgramId })
                          }
                        />
                        <RecordedTravelField
                          label="Field-to-hive route"
                          emptyLabel="No return route"
                          programId={profile.returnProgramId}
                          programs={eligiblePrograms}
                          onChange={(returnProgramId) =>
                            patch({ returnProgramId })
                          }
                        />
                        <NumberField
                          label="Conversion duration (seconds)"
                          value={profile.convertSeconds}
                          min={0}
                          max={600}
                          disabled={
                            !eligiblePrograms.some(
                              ({ id }) => id === profile.returnProgramId,
                            )
                          }
                          onChange={(value) => patch({ convertSeconds: value })}
                        />
                      </div>
                    </div>
                  )}
                </Panel>
              )}
              {(section === "gather" || settingsPanel !== "navigation") && (
                <Panel
                  title="Backpack return"
                  description="Return early when a saved backpack image matches. Capture the trigger from your game in Tools."
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Full backpack image">
                      <select
                        className={inputClass}
                        value={profile.backpackTemplateId ?? ""}
                        onChange={(event) =>
                          patch({
                            backpackTemplateId: event.target.value
                              ? Number(event.target.value)
                              : undefined,
                          })
                        }
                      >
                        <option value="">Use gather duration</option>
                        {templates.map((template) => (
                          <option key={template.id} value={template.id}>
                            {template.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <NumberField
                      label="Backpack match confidence"
                      value={profile.backpackThreshold ?? 0.9}
                      min={0.5}
                      max={1}
                      step={0.01}
                      disabled={!profile.backpackTemplateId}
                      onChange={(value) => patch({ backpackThreshold: value })}
                    />
                  </div>
                </Panel>
              )}
            </>
          )}
        </div>
      </div>
    </fieldset>
  );
}
