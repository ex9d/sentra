import { useCallback, useState } from "react";
import {
  Clock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Monitor,
} from "lucide-react";
import {
  controlClientWindow,
  setClientAntiAfk,
} from "@renderer/api/clientControls";
import GenericContextMenu from "@renderer/components/UI/menus/GenericContextMenu";
import type { WatcherSession } from "../hooks/useWatcher";

export default function SessionControls({
  session,
  onError,
  privacyMode,
}: {
  session: WatcherSession;
  onError: (message: string) => void;
  privacyMode?: boolean;
}) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => setPosition(null), []);
  const run = async (operation: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The client action failed";
      setError(message);
      onError(message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Client actions"
        aria-haspopup="menu"
        aria-expanded={position !== null}
        disabled={busy}
        title={
          error
            ? privacyMode
              ? "Client action failed"
              : error
            : "Client actions"
        }
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          setPosition(
            position ? null : { x: bounds.right - 210, y: bounds.bottom + 4 },
          );
        }}
        className={`rounded-md p-1.5 transition-colors hover:bg-[var(--color-surface-hover)] disabled:opacity-40 ${error ? "text-red-400" : "text-[var(--color-text-muted)]"}`}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      <GenericContextMenu
        position={position}
        onClose={close}
        width={210}
        sections={[
          {
            items: [
              {
                label: "Focus client",
                icon: <Monitor size={14} />,
                onClick: () =>
                  void run(() => controlClientWindow("focus", session.id)),
              },
              {
                label: "Minimize client",
                icon: <Minimize2 size={14} />,
                onClick: () =>
                  void run(() => controlClientWindow("minimize", session.id)),
              },
              {
                label: "Restore client",
                icon: <Maximize2 size={14} />,
                onClick: () =>
                  void run(() => controlClientWindow("restore", session.id)),
              },
            ],
          },
          {
            items: [
              {
                label:
                  session.antiAfkEnabled === false
                    ? "Allow anti-AFK for client"
                    : "Pause anti-AFK for client",
                icon: <Clock size={14} />,
                onClick: () =>
                  void run(() =>
                    setClientAntiAfk(
                      session.id,
                      session.antiAfkEnabled === false,
                    ),
                  ),
              },
            ],
          },
        ]}
      />
    </div>
  );
}
