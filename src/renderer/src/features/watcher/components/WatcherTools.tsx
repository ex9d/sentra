import { useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { controlClientWindow } from "@renderer/api/clientControls";
import CustomCheckbox from "@renderer/components/UI/buttons/CustomCheckbox";
import {
  useSettings,
  useUpdateSettings,
} from "@renderer/features/settings/api/useSettings";
import type { WatcherConfig } from "../hooks/useWatcher";

export default function WatcherTools({
  hasClients,
  config,
  onUpdateConfig,
  disabled = false,
  privacyMode,
}: {
  hasClients: boolean;
  config: WatcherConfig;
  onUpdateConfig: (patch: Partial<WatcherConfig>) => Promise<void>;
  disabled?: boolean;
  privacyMode?: boolean;
}) {
  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (operation: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "The client action failed",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-2xs text-[var(--color-text-secondary)]">
        <label
          className="flex items-center gap-2"
          title="Rejoin disconnected clients with the saved target, within the configured retry limit. Launching accounts does not enable this automatically."
        >
          <CustomCheckbox
            ariaLabel="Enable auto-rejoin"
            checked={config.autoRestart}
            disabled={busy || disabled}
            onChange={() =>
              void run(() =>
                onUpdateConfig({ autoRestart: !config.autoRestart }),
              )
            }
          />
          Auto-rejoin
          <span className="text-[var(--color-text-muted)]">
            · {config.restartDelaySeconds}s delay
          </span>
        </label>
        <label
          className="flex items-center gap-2"
          title="Off by default. Sends F13 only to tracked clients while you are idle. May briefly switch focus. Hidden or minimized clients may be skipped."
        >
          <CustomCheckbox
            ariaLabel="Enable anti-AFK"
            checked={settings?.antiAfkEnabled ?? false}
            disabled={busy || updateSettings.isPending || !settings}
            onChange={() =>
              void run(() =>
                updateSettings.mutateAsync({
                  antiAfkEnabled: !settings?.antiAfkEnabled,
                }),
              )
            }
          />
          Anti-AFK
          <span className="text-[var(--color-text-muted)]">
            · {settings?.antiAfkIntervalMinutes ?? 10} min · idle only
          </span>
        </label>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            disabled={busy || !hasClients}
            onClick={() => void run(() => controlClientWindow("minimizeAll"))}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-[var(--color-surface-hover)] disabled:opacity-40"
          >
            <Minimize2 size={13} /> Minimize all
          </button>
          <button
            type="button"
            disabled={busy || !hasClients}
            onClick={() => void run(() => controlClientWindow("restoreAll"))}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-[var(--color-surface-hover)] disabled:opacity-40"
          >
            <Maximize2 size={13} /> Restore all
          </button>
        </div>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-500/20 bg-red-500/5 p-2 text-xs text-red-400"
        >
          {privacyMode
            ? "Client action failed. Turn off privacy mode to view details."
            : error}
        </p>
      )}
    </div>
  );
}
