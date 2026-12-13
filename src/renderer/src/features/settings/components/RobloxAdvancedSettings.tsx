import { api } from "@renderer/api";
import { platform } from "@renderer/api/platform";
import { Button } from "@renderer/components/UI/buttons/Button";
import CustomCheckbox from "@renderer/components/UI/buttons/CustomCheckbox";
import type { Settings } from "@renderer/types";
import {
  Clock,
  Cpu,
  Database,
  Layers,
  Monitor,
  RefreshCw,
  Tag,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

interface RobloxAdvancedSettingsProps {
  settings: Settings;
  onSettingsChange: (settings: Partial<Settings>) => Promise<void>;
  onClose: () => void;
  onWorkingChange?: (working: boolean) => void;
}

function extractRobloxSettings(settings: Settings) {
  return {
    antiAfkEnabled: settings.antiAfkEnabled ?? false,
    antiAfkIntervalMinutes: settings.antiAfkIntervalMinutes ?? 10,
    timeoutRelaunchEnabled: settings.timeoutRelaunchEnabled ?? false,
    timeoutRelaunchSeconds: settings.timeoutRelaunchSeconds ?? 3600,
    windowLayoutEnabled: settings.windowLayoutEnabled ?? false,
    windowLayoutPattern: settings.windowLayoutPattern ?? "grid",
    windowLayoutSpacing: settings.windowLayoutSpacing ?? 12,
    windowLayoutColumns: settings.windowLayoutColumns ?? 3,
    windowLayoutWidth: settings.windowLayoutWidth ?? 0,
    windowLayoutHeight: settings.windowLayoutHeight ?? 0,
    enableOptimizations: settings.enableOptimizations ?? false,
    renameWindowsEnabled: settings.renameWindowsEnabled ?? false,
    lowEndGraphics: settings.lowEndGraphics ?? false,
    framerateCapEnabled: settings.framerateCapEnabled ?? false,
    framerateCapValue: settings.framerateCapValue ?? 60,
    optimizeRamEnabled: settings.optimizeRamEnabled ?? false,
    ramOptimization: settings.ramOptimization ?? 2048,
    cpuOptimization: settings.cpuOptimization ?? 0,
  };
}

type ClientSettings = ReturnType<typeof extractRobloxSettings>;
const numberFields = {
  antiAfkIntervalMinutes: {
    label: "Interval (minutes)",
    name: "Anti-AFK interval in minutes",
    min: 1,
    max: 19,
  },
  timeoutRelaunchSeconds: {
    label: "Interval (seconds)",
    name: "Relaunch interval in seconds",
    min: 60,
    max: 86400,
  },
  windowLayoutWidth: { label: "Width", name: "Width", min: 200, max: 3840 },
  windowLayoutHeight: { label: "Height", name: "Height", min: 150, max: 2160 },
  framerateCapValue: {
    label: "Frames per second",
    name: "Frames per second",
    min: 15,
    max: 360,
  },
  ramOptimization: {
    label: "Threshold (MB)",
    name: "RAM cleanup threshold in MB",
    min: 100,
    max: 16384,
  },
  cpuOptimization: {
    label: "CPU (%)",
    name: "CPU limit percent",
    min: 1,
    max: 100,
  },
} satisfies Record<
  string,
  { label: string; name: string; min: number; max: number }
>;
type NumberField = keyof typeof numberFields;
type Flags = {
  [K in keyof ClientSettings]: ClientSettings[K] extends boolean ? K : never;
}[keyof ClientSettings];
type Draft = Omit<ClientSettings, NumberField>;

function automaticSize(key: NumberField) {
  return key === "windowLayoutWidth" || key === "windowLayoutHeight";
}

function parseNumber(key: NumberField, raw: string | null) {
  if (raw === null) return;
  const value = Number(raw);
  if (automaticSize(key) && value === 0) return 0;
  const { min, max } = numberFields[key];
  if (raw !== "" && Number.isInteger(value) && value >= min && value <= max)
    return value;
}

async function arrangeWindows(settings: ClientSettings) {
  const result = await api.tileGameWindows({
    pattern: settings.windowLayoutPattern,
    spacing: settings.windowLayoutSpacing,
    columns: settings.windowLayoutColumns,
    width: settings.windowLayoutWidth,
    height: settings.windowLayoutHeight,
  });
  if (!result.success) throw new Error(result.message);
  return result.message;
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h4 className="col-span-full mt-2 flex items-center gap-3 text-2xs font-semibold text-[var(--color-text-secondary)] after:h-px after:flex-1 after:bg-[var(--color-border)]">
      {children}
    </h4>
  );
}

function ClientOption({
  icon: Icon,
  label,
  description,
  checked,
  onChange,
  disabled,
  children,
  wide,
}: {
  icon: LucideIcon;
  label: string;
  description: string;
  checked: boolean;
  onChange?: () => void;
  disabled: boolean;
  children?: ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 ${wide ? "col-span-full" : ""}`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-[var(--color-text-secondary)]">
          <Icon size={14} className="shrink-0" aria-hidden="true" />
          <h5 className="text-xs font-semibold text-[var(--color-text-primary)]">
            {label}
          </h5>
        </div>
        <CustomCheckbox
          checked={checked}
          ariaLabel={label}
          onChange={onChange ?? (() => {})}
          disabled={disabled}
        />
      </div>
      <p className="text-2xs leading-relaxed text-[var(--color-text-muted)]">
        {description}
      </p>
      {children && (
        <div className="mt-2 border-t border-[var(--color-border)] pt-2">
          {children}
        </div>
      )}
    </div>
  );
}

const inputClass =
  "w-full min-w-0 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-secondary)] px-2 py-1.5 text-xs text-[var(--color-text-primary)] focus:border-[var(--accent-color)] focus:outline-none disabled:opacity-50 aria-invalid:border-red-400";

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

export default function RobloxAdvancedSettings({
  settings,
  onSettingsChange,
  onClose,
  onWorkingChange,
}: RobloxAdvancedSettingsProps) {
  const windows = platform.isWindows;
  const clientSupport = windows || platform.isMac;
  // A confirmed Save can leave the dialog open for an arrangement retry,
  // before the refreshed settings have reached this component.
  const [committed, setCommitted] = useState<Partial<ClientSettings>>({});
  const saved = { ...extractRobloxSettings(settings), ...committed };
  const [draft, setDraft] = useState<Partial<Draft>>({});
  // Keep what the user typed until Save; null represents an incomplete number
  // reported as badInput (distinct from deliberately blank Auto dimensions).
  const [numbers, setNumbers] = useState<
    Partial<Record<NumberField, string | null>>
  >({});
  const [cpuEnabled, setCpuEnabled] = useState<boolean>();
  const [operation, setOperation] = useState<"save" | "arrange">();
  const [feedback, setFeedback] = useState<{
    text: string;
    field?: NumberField;
    error?: boolean;
  }>();
  const working = useRef(false);
  const busy = !!operation;
  const local = { ...saved, ...draft };
  const cpuLimited = cpuEnabled ?? saved.cpuOptimization > 0;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setFeedback(undefined);
  };
  const flag = (key: Flags, supported = true) => ({
    checked: local[key],
    onChange: () => set(key, !local[key]),
    disabled: busy || !supported,
  });
  const rawValue = (key: NumberField) => {
    if (numbers[key] !== undefined) return numbers[key];
    const value = saved[key];
    return automaticSize(key) && value === 0
      ? ""
      : String(key === "cpuOptimization" && value === 0 ? 20 : value);
  };
  const numberInput = (key: NumberField, wide = false) => {
    const { label, name, min, max } = numberFields[key];
    const auto = automaticSize(key);
    return (
      <label
        className={`text-2xs text-[var(--color-text-secondary)] ${wide ? "block space-y-1" : "flex items-center justify-between gap-2"}`}
      >
        <span>{label}</span>
        <input
          className={`${inputClass} ${wide ? "" : "max-w-[5.5rem] text-right"}`}
          type="number"
          aria-label={name}
          aria-invalid={feedback?.field === key || undefined}
          min={auto ? 0 : min}
          max={max}
          step={1}
          placeholder={auto ? "Auto" : undefined}
          value={rawValue(key) ?? ""}
          disabled={busy}
          onChange={(event) => {
            const { validity, value } = event.currentTarget;
            setNumbers((current) => ({
              ...current,
              [key]: validity.badInput ? null : value,
            }));
            setFeedback(undefined);
          }}
        />
      </label>
    );
  };

  const changes: Partial<ClientSettings> = {};
  for (const key of Object.keys(draft) as (keyof Draft)[]) {
    if (
      !local.windowLayoutEnabled &&
      key.startsWith("windowLayout") &&
      key !== "windowLayoutEnabled"
    )
      continue;
    if (local[key] !== saved[key])
      Object.assign(changes, { [key]: local[key] });
  }
  const invalid: NumberField[] = [];
  const activeNumbers: readonly [NumberField, boolean, boolean][] = [
    [
      "antiAfkIntervalMinutes",
      clientSupport && local.antiAfkEnabled,
      !saved.antiAfkEnabled,
    ],
    [
      "timeoutRelaunchSeconds",
      clientSupport && local.timeoutRelaunchEnabled,
      !saved.timeoutRelaunchEnabled,
    ],
    [
      "windowLayoutWidth",
      clientSupport && local.windowLayoutEnabled,
      !saved.windowLayoutEnabled,
    ],
    [
      "windowLayoutHeight",
      clientSupport && local.windowLayoutEnabled,
      !saved.windowLayoutEnabled,
    ],
    [
      "ramOptimization",
      windows && local.optimizeRamEnabled,
      !saved.optimizeRamEnabled,
    ],
    ["cpuOptimization", windows && cpuLimited, saved.cpuOptimization === 0],
    [
      "framerateCapValue",
      windows && local.framerateCapEnabled,
      !saved.framerateCapEnabled,
    ],
  ];
  for (const [key, active, justEnabled] of activeNumbers) {
    if (!active || (numbers[key] === undefined && !justEnabled)) continue;
    const value = parseNumber(key, rawValue(key));
    if (value === undefined) invalid.push(key);
    else if (value !== saved[key]) changes[key] = value;
  }
  if (windows && !cpuLimited && saved.cpuOptimization !== 0)
    changes.cpuOptimization = 0;
  const keys = Object.keys(changes);
  const layoutChanged =
    keys.some((key) => key.startsWith("windowLayout")) ||
    invalid.some(automaticSize);

  const run = async (action: "save" | "arrange", task: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setOperation(action);
    onWorkingChange?.(true);
    setFeedback(undefined);
    try {
      await task();
    } catch (error) {
      setFeedback({
        error: true,
        text: errorMessage(
          error,
          action === "save"
            ? "Could not save settings."
            : "Could not arrange client windows.",
        ),
      });
    } finally {
      working.current = false;
      setOperation(undefined);
      onWorkingChange?.(false);
    }
  };
  const save = () => {
    const field = invalid[0];
    if (field) {
      const { name, min, max } = numberFields[field];
      setFeedback({
        field,
        error: true,
        text: `${name}: enter a whole number from ${min} to ${max}${automaticSize(field) ? ", or leave blank for Auto" : ""}.`,
      });
      return;
    }
    void run("save", async () => {
      if (keys.length) {
        await onSettingsChange(changes);
        setCommitted((current) => ({ ...current, ...changes }));
        setDraft({});
        setNumbers({});
        setCpuEnabled(undefined);
        if (layoutChanged && local.windowLayoutEnabled && clientSupport) {
          try {
            await arrangeWindows({ ...saved, ...changes });
          } catch (error) {
            throw new Error(
              `Settings saved, but windows could not be arranged: ${errorMessage(error, "Client-window control failed")}`,
            );
          }
        }
      }
      onClose();
    });
  };
  const arrange = () => {
    if (layoutChanged || !local.windowLayoutEnabled || !clientSupport) return;
    void run("arrange", async () =>
      setFeedback({ text: await arrangeWindows(saved) }),
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="mb-3 text-xs leading-relaxed text-[var(--color-text-secondary)]">
        <span className="font-semibold">All tracked Roblox clients.</span> These
        are app settings, not Macro capture or account setup.
      </p>
      <div className="@container/advanced min-h-0 flex-1 overflow-y-auto pr-1 pb-3 styled-scrollbar">
        <div className="grid gap-2.5 @min-[460px]/advanced:grid-cols-2">
          <SectionLabel>While clients are running</SectionLabel>
          <ClientOption
            icon={Clock}
            label="Anti-AFK"
            description={
              clientSupport
                ? `Sends F13 to eligible tracked clients while you’re idle. Pauses while Macro owns input.${platform.isMac ? " Requires Accessibility." : ""}`
                : "Requires Windows or macOS."
            }
            {...flag("antiAfkEnabled", clientSupport)}
          >
            {clientSupport &&
              local.antiAfkEnabled &&
              numberInput("antiAfkIntervalMinutes")}
          </ClientOption>
          <ClientOption
            icon={RefreshCw}
            label="Timeout relaunch"
            description={
              clientSupport
                ? "With Watcher running and the vault unlocked, relaunch tracked in-game clients after the interval. Does not restart loading or failed clients."
                : "Requires Windows or macOS."
            }
            {...flag("timeoutRelaunchEnabled", clientSupport)}
          >
            {clientSupport &&
              local.timeoutRelaunchEnabled &&
              numberInput("timeoutRelaunchSeconds")}
          </ClientOption>

          <SectionLabel>Client windows</SectionLabel>
          <ClientOption
            icon={Monitor}
            label="Arrange client windows"
            description={
              clientSupport
                ? `Save a layout for visible, tracked clients. Use Arrange now after launching clients; Sentra does not auto-arrange on launch.${platform.isMac ? " Requires Accessibility and Automation." : ""}`
                : "Requires Windows or macOS."
            }
            wide
            {...flag("windowLayoutEnabled", clientSupport)}
          >
            {clientSupport && local.windowLayoutEnabled && (
              <div className="space-y-2">
                <div className="grid gap-2 @min-[460px]/advanced:grid-cols-2">
                  <label className="block space-y-1 text-2xs text-[var(--color-text-secondary)]">
                    <span>Pattern</span>
                    <select
                      className={inputClass}
                      aria-label="Window layout pattern"
                      value={local.windowLayoutPattern}
                      disabled={busy}
                      onChange={(event) =>
                        set(
                          "windowLayoutPattern",
                          event.target
                            .value as ClientSettings["windowLayoutPattern"],
                        )
                      }
                    >
                      <option value="grid">Grid</option>
                      <option value="rows">Rows</option>
                      <option value="columns">Columns</option>
                      <option value="cascade">Cascade</option>
                    </select>
                  </label>
                  <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                    <label className="min-w-[6rem] flex-1 text-2xs text-[var(--color-text-secondary)]">
                      <span className="flex justify-between gap-1">
                        Spacing{" "}
                        <span aria-hidden="true">
                          {local.windowLayoutSpacing}
                        </span>
                      </span>
                      <input
                        className="block w-full accent-[var(--accent-color)]"
                        type="range"
                        min={0}
                        max={64}
                        disabled={busy}
                        value={local.windowLayoutSpacing}
                        onChange={(event) =>
                          set("windowLayoutSpacing", Number(event.target.value))
                        }
                      />
                    </label>
                    {local.windowLayoutPattern === "grid" && (
                      <label className="min-w-[6rem] flex-1 text-2xs text-[var(--color-text-secondary)]">
                        <span className="flex justify-between gap-1">
                          Grid columns{" "}
                          <span aria-hidden="true">
                            {local.windowLayoutColumns}
                          </span>
                        </span>
                        <input
                          className="block w-full accent-[var(--accent-color)]"
                          type="range"
                          min={1}
                          max={16}
                          disabled={busy}
                          value={local.windowLayoutColumns}
                          onChange={(event) =>
                            set(
                              "windowLayoutColumns",
                              Number(event.target.value),
                            )
                          }
                        />
                      </label>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {numberInput("windowLayoutWidth", true)}
                  {numberInput("windowLayoutHeight", true)}
                </div>
                <p className="text-2xs leading-relaxed text-[var(--color-text-muted)]">
                  Leave sizes blank for Auto. Custom sizes are limited by the
                  available display area and Roblox’s minimum window size.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={arrange}
                    disabled={busy || layoutChanged}
                  >
                    {operation === "arrange" ? "Arranging…" : "Arrange now"}
                  </Button>
                  {layoutChanged && (
                    <span className="text-2xs text-[var(--color-text-muted)]">
                      Save the layout to apply it.
                    </span>
                  )}
                </div>
              </div>
            )}
          </ClientOption>

          <SectionLabel>
            {windows
              ? "Windows performance and titles"
              : "Windows only · unavailable here"}
          </SectionLabel>
          <ClientOption
            icon={Zap}
            label="System optimizations"
            description={
              windows
                ? "Lower tracked process priority and restore it when disabled."
                : "Process priority control requires Windows."
            }
            {...flag("enableOptimizations", windows)}
          />
          <ClientOption
            icon={Database}
            label="RAM cleanup"
            description={
              windows
                ? "Trim idle background clients above the threshold. This is not a hard RAM cap."
                : "Working-set cleanup requires Windows."
            }
            {...flag("optimizeRamEnabled", windows)}
          >
            {windows &&
              local.optimizeRamEnabled &&
              numberInput("ramOptimization")}
          </ClientOption>
          <ClientOption
            icon={Cpu}
            label="CPU limiter"
            description={
              windows
                ? "Cap CPU per tracked client as a percentage of total CPU. Disabling releases the cap."
                : "CPU caps require Windows."
            }
            checked={cpuLimited}
            disabled={busy || !windows}
            onChange={() => {
              setCpuEnabled(!cpuLimited);
              setFeedback(undefined);
            }}
          >
            {windows && cpuLimited && numberInput("cpuOptimization")}
          </ClientOption>
          <ClientOption
            icon={Tag}
            label="Name client windows"
            description={
              windows
                ? "Show usernames in tracked window titles and restore the originals when disabled."
                : "Client window title control requires Windows."
            }
            {...flag("renameWindowsEnabled", windows)}
          />
          <ClientOption
            icon={Layers}
            label="Low-End Mode"
            description={
              windows
                ? "Apply the lowest saved Roblox graphics quality on the next client launch."
                : "Changing saved Roblox graphics quality requires Windows."
            }
            {...flag("lowEndGraphics", windows)}
          />
          <ClientOption
            icon={RefreshCw}
            label="FPS Cap"
            description={
              windows
                ? "Change Roblox’s saved Maximum Frame Rate on the next client launch. Disabling restores the previous value on launch."
                : "Changing Roblox’s saved Maximum Frame Rate requires Windows."
            }
            {...flag("framerateCapEnabled", windows)}
          >
            {windows &&
              local.framerateCapEnabled &&
              numberInput("framerateCapValue")}
          </ClientOption>

          <SectionLabel>Not implemented</SectionLabel>
          <ClientOption
            icon={Monitor}
            label="DirectX 12"
            description="Sentra does not change the Roblox rendering backend."
            checked={settings.useDirectX12 ?? false}
            disabled
          />
          <ClientOption
            icon={Monitor}
            label="Headless Mode"
            description="Roblox clients continue to render normally."
            checked={settings.headlessModeEnabled ?? false}
            disabled
          />
        </div>
      </div>
      <div className="shrink-0 space-y-2 border-t border-[var(--color-border)] pt-3">
        {feedback && (
          <p
            role={feedback.error ? "alert" : "status"}
            className={`break-words text-xs ${feedback.error ? "text-red-400" : "text-[var(--color-text-secondary)]"}`}
          >
            {feedback.text}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-2xs text-[var(--color-text-muted)]">
            {keys.length || invalid.length
              ? "Unsaved changes"
              : "No pending changes"}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={save}>
            {operation === "save" ? "Saving…" : "Save Settings"}
          </Button>
        </div>
      </div>
    </div>
  );
}
