import { Button } from "@renderer/components/UI/buttons/Button";
import { useEffect } from "react";
import { useFullscreen } from "./FullscreenProvider";

export function FullscreenExitButton() {
  const view = useFullscreen();
  if (!view?.active) return null;
  return (
    <div className="relative shrink-0">
      <Button
        data-fullscreen-exit
        type="button"
        size="sm"
        variant="outline"
        aria-disabled={view.pending || undefined}
        onClick={() => void view.setActive(false)}
      >
        {view.pending ? "Exiting…" : "Exit fullscreen"}
      </Button>
      {view.error && (
        <p
          role="alert"
          className="absolute top-full right-0 z-40 mt-1 w-max max-w-[min(16rem,80vw)] rounded border border-[var(--color-border)] bg-[var(--color-surface)] p-2 text-xs text-[var(--color-text-primary)]"
        >
          {view.error}
        </p>
      )}
    </div>
  );
}

export function FullscreenGateExit() {
  const { active, exitForGate } = useFullscreen() ?? {};
  useEffect(() => {
    exitForGate?.();
  }, [exitForGate]);

  // Leave a manual retry on the gate if the OS rejects the automatic exit.
  return active ? (
    <div className="fixed right-3 top-2 z-system">
      <FullscreenExitButton />
    </div>
  ) : null;
}
