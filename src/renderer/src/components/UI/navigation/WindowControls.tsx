import { platform } from "@renderer/api/platform";
import { desktopWindow } from "@renderer/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";

export default function WindowControls() {
  const isWindows = platform.isWindows;
  const [maximized, setMaximized] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!isWindows) return;
    let active = true;
    let stop: (() => void) | undefined;
    const update = () => {
      void desktopWindow
        .isMaximized()
        .then((value) => {
          if (active) setMaximized(value);
        })
        .catch(() => {});
    };
    update();
    void desktopWindow
      .onResized(update)
      .then((listener) => {
        if (active) stop = listener;
        else listener();
      })
      .catch(() => {});
    return () => {
      active = false;
      stop?.();
    };
  }, [isWindows]);
  if (!isWindows) return null;
  const perform = async (action: "minimize" | "toggleMaximize" | "close") => {
    setError(null);
    try {
      await desktopWindow[action]();
      if (action === "toggleMaximize")
        setMaximized(await desktopWindow.isMaximized());
    } catch (error) {
      setError(error instanceof Error ? error.message : "Window action failed");
    }
  };
  return (
    <div
      className="fixed top-0 right-0 z-system flex h-[45px] text-[var(--color-text-primary,#ffffff)]"
      aria-label="Window controls"
    >
      <button
        aria-label="Minimize window"
        className="flex w-[46px] items-center justify-center hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
        onClick={() => void perform("minimize")}
      >
        <Minus size={14} />
      </button>
      <button
        aria-label={maximized ? "Restore window" : "Maximize window"}
        className="flex w-[46px] items-center justify-center hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
        onClick={() => void perform("toggleMaximize")}
      >
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button
        aria-label="Close window"
        className="flex w-[46px] items-center justify-center hover:bg-red-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
        onClick={() => void perform("close")}
      >
        <X size={16} />
      </button>
      {error && (
        <p
          role="alert"
          className="absolute right-2 top-12 w-64 rounded-lg border border-red-500/30 bg-[var(--color-surface,#151515)] p-3 text-xs text-red-400"
        >
          {error}
        </p>
      )}
    </div>
  );
}
