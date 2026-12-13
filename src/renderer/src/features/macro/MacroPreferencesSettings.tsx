import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { useDiscordPresence } from "@renderer/features/settings/api/useDiscordPresence";
import { macroCommand } from "./api";
import { Field, inputClass, Panel } from "./controls";

export interface MacroPreferences {
  startDelaySeconds: number;
  loadTimeoutSeconds: number;
  detectionFps: 1 | 2 | 4;
}

const defaults: MacroPreferences = {
  startDelaySeconds: 3,
  loadTimeoutSeconds: 120,
  detectionFps: 4,
};

export function readMacroPreferences(value: unknown): MacroPreferences {
  const prefs = value as Partial<MacroPreferences> | null;
  if (
    !prefs ||
    !Number.isInteger(prefs.startDelaySeconds) ||
    prefs.startDelaySeconds! < 0 ||
    prefs.startDelaySeconds! > 10 ||
    !Number.isInteger(prefs.loadTimeoutSeconds) ||
    prefs.loadTimeoutSeconds! < 30 ||
    prefs.loadTimeoutSeconds! > 120 ||
    ![1, 2, 4].includes(prefs.detectionFps!)
  ) {
    throw new Error(
      "Use a 0–10s start delay, 30–120s load timeout, and 1, 2 or 4 FPS.",
    );
  }
  return {
    startDelaySeconds: prefs.startDelaySeconds!,
    loadTimeoutSeconds: prefs.loadTimeoutSeconds!,
    detectionFps: prefs.detectionFps!,
  };
}

function preferenceDraft(prefs: MacroPreferences) {
  return {
    startDelaySeconds: String(prefs.startDelaySeconds),
    loadTimeoutSeconds: String(prefs.loadTimeoutSeconds),
    detectionFps: prefs.detectionFps,
  };
}

const timing = [
  {
    key: "startDelaySeconds",
    label: "Start delay (seconds)",
    min: 0,
    max: 10,
    description: "Countdown after preparation and before focusing Roblox.",
  },
  {
    key: "loadTimeoutSeconds",
    label: "Load timeout (seconds)",
    min: 30,
    max: 120,
    description: "Time allowed for the entire client preparation.",
  },
] as const;

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export default function MacroPreferencesSettings({
  active,
  disabled,
  logLevel,
  onLogLevelChange,
  onWorkingChange,
  view,
}: {
  active: boolean;
  disabled: boolean;
  logLevel: string;
  onLogLevelChange: (level: string) => void;
  onWorkingChange: (working: boolean) => void;
  view: "misc" | "capture";
}) {
  const [preferences, setPreferences] = useState<MacroPreferences>();
  const [draft, setDraft] = useState<ReturnType<typeof preferenceDraft>>();
  const [loadError, setLoadError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const mounted = useRef(false);
  const loadRequest = useRef<symbol | null>(null);
  const working = useRef(false);
  const load = useCallback(async () => {
    const request = Symbol();
    loadRequest.current = request;
    setLoadError(undefined);
    setNotice("");
    setError("");
    try {
      const saved = readMacroPreferences(
        await macroCommand({ action: "getPreferences" }),
      );
      if (request !== loadRequest.current) return;
      setPreferences(saved);
      setDraft(preferenceDraft(saved));
    } catch (failure) {
      if (request === loadRequest.current) setLoadError(message(failure));
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      loadRequest.current = null;
    };
  }, [load]);
  const misc = view === "misc";
  const changedTiming =
    draft &&
    timing.some(({ key }) => draft[key] !== String(preferences?.[key]));
  const changedCapture =
    draft && draft.detectionFps !== preferences?.detectionFps;
  const dirty = !!(changedTiming || changedCapture);
  const dirtySections =
    changedTiming && changedCapture
      ? "Misc and Capture"
      : changedTiming
        ? "Misc"
        : "Capture";
  const locked = disabled || saving;
  const edit = <K extends keyof NonNullable<typeof draft>>(
    key: K,
    value: NonNullable<typeof draft>[K],
  ) => {
    setDraft((current) => current && { ...current, [key]: value });
    setError("");
    setNotice("");
  };
  const discard = () => {
    setDraft(preferences ? preferenceDraft(preferences) : undefined);
    setError("");
    setNotice("");
  };
  const save = async () => {
    if (disabled || working.current || !draft || !dirty) return;
    for (const { key, min, max, label } of timing) {
      const raw = draft[key];
      const value = Number(raw);
      if (
        !raw.trim() ||
        !Number.isInteger(value) ||
        value < min ||
        value > max
      ) {
        setError(
          `${label} in Misc must be a whole number from ${min} to ${max}.`,
        );
        return;
      }
    }
    working.current = true;
    onWorkingChange(true);
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = readMacroPreferences(
        await macroCommand({
          action: "savePreferences",
          program: {
            config: {
              startDelaySeconds: Number(draft.startDelaySeconds),
              loadTimeoutSeconds: Number(draft.loadTimeoutSeconds),
              detectionFps: draft.detectionFps,
            },
          },
        }),
      );
      if (mounted.current) {
        setPreferences(saved);
        setDraft(preferenceDraft(saved));
        setLoadError(undefined);
        setNotice("Saved. Applies on next start.");
      }
    } catch (failure) {
      if (mounted.current) setError(`Options not saved: ${message(failure)}`);
    } finally {
      working.current = false;
      onWorkingChange(false);
      if (mounted.current) setSaving(false);
    }
  };
  return (
    <div className="space-y-3">
      <Panel title={misc ? "Startup timing" : "Detection rate"}>
        <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
          <span className="font-semibold">All Macro accounts.</span>{" "}
          {misc
            ? "Timing changes take effect on the next start. An active countdown or preparation keeps its original timing."
            : "Sets how often automatic navigation checks Roblox frames on the next run. This does not change Roblox’s render FPS."}
        </p>
        {!draft ? (
          loadError ? (
            <div className="space-y-2">
              <p role="alert" className="break-words text-xs text-red-400">
                Could not load Macro options: {loadError}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={locked}
                  onClick={() => void load()}
                >
                  Retry loading
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={locked}
                  onClick={() => setDraft(preferenceDraft(defaults))}
                >
                  Use defaults
                </Button>
              </div>
            </div>
          ) : (
            <p role="status" className="text-xs text-[var(--color-text-muted)]">
              Loading Macro options…
            </p>
          )
        ) : (
          <>
            <fieldset disabled={locked} className="grid gap-3 sm:grid-cols-2">
              {misc ? (
                timing.map(({ key, label, min, max, description }) => (
                  <div key={key} className="min-w-0 space-y-1">
                    <Field label={label}>
                      <input
                        className={inputClass}
                        aria-describedby={`macro-${key}-hint`}
                        type="number"
                        min={min}
                        max={max}
                        step={1}
                        value={draft[key]}
                        onChange={(event) => edit(key, event.target.value)}
                      />
                    </Field>
                    <p
                      id={`macro-${key}-hint`}
                      className="text-2xs leading-snug text-[var(--color-text-muted)]"
                    >
                      {min}–{max}s. {description}
                    </p>
                  </div>
                ))
              ) : (
                <Field label="Detection rate">
                  <select
                    className={inputClass}
                    value={draft.detectionFps}
                    onChange={(event) =>
                      edit(
                        "detectionFps",
                        Number(
                          event.target.value,
                        ) as MacroPreferences["detectionFps"],
                      )
                    }
                  >
                    {[1, 2, 4].map((fps) => (
                      <option key={fps} value={fps}>
                        {fps} FPS
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="break-words text-xs text-red-400">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] pt-3">
              <Button
                type="button"
                size="sm"
                disabled={locked || !dirty}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Save options"}
              </Button>
              {dirty && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={locked}
                  onClick={discard}
                >
                  Discard changes
                </Button>
              )}
              <span
                role="status"
                className="text-xs text-[var(--color-text-muted)]"
              >
                {notice ||
                  (!preferences
                    ? "Defaults are a draft until you save."
                    : dirty
                      ? `Unsaved: ${dirtySections}. Save applies both sections.`
                      : "Save applies Misc and Capture together.")}
              </span>
            </div>
          </>
        )}
      </Panel>
      {misc && (
        <>
          <Panel title="Activity viewer">
            <div className="grid items-end gap-2 sm:grid-cols-2">
              <Field label="Displayed log level">
                <select
                  className={inputClass}
                  value={logLevel}
                  onChange={(event) => onLogLevelChange(event.target.value)}
                >
                  <option value="all">All events</option>
                  <option value="info">Info</option>
                  <option value="warn">Warnings</option>
                  <option value="error">Errors</option>
                </select>
              </Field>
              <p className="text-2xs leading-snug text-[var(--color-text-muted)]">
                Filters the viewer immediately. Webhook delivery has a separate
                filter in Reports.
              </p>
            </div>
          </Panel>
          {active && <MacroPresence />}
        </>
      )}
    </div>
  );
}

function MacroPresence() {
  const { presence, togglePresence, enabled, status } = useDiscordPresence();
  return (
    <Panel title="Discord presence">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--accent-color)]"
            checked={enabled}
            disabled={
              presence.isPending || presence.isError || togglePresence.isPending
            }
            onChange={(event) => togglePresence.mutate(event.target.checked)}
          />
          Rich Presence
        </label>
        <span role="status" className="text-xs text-[var(--color-text-muted)]">
          {status}
        </span>
      </div>
      <p className="text-2xs text-[var(--color-text-muted)]">
        Shared with App Settings → General. Not used for Macro webhook reports.
      </p>
      {presence.isError && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void presence.refetch()}
          disabled={presence.isFetching}
        >
          Retry Discord status
        </Button>
      )}
      {togglePresence.error && (
        <p role="alert" className="break-words text-xs text-red-400">
          {togglePresence.error.message}
        </p>
      )}
    </Panel>
  );
}
