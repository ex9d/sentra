import { useEffect, useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";

const stages = [
  ["resolving", "Destination"],
  ["checkingClient", "Client"],
  ["launching", "Launch"],
  ["waitingForLog", "Launch log"],
  ["waitingForJoin", "Join game"],
  ["verifyingAccount", "Account"],
  ["ready", "Ready"],
] as const;

export interface PreparationProgress {
  accountId: string;
  preparationId: number;
  phase: (typeof stages)[number][0] | "failed" | "cancelled";
  message: string;
  elapsedMs: number;
  timeoutMs: number;
  sessionId: string | null;
}

export function readPreparationProgress(
  value: unknown,
): PreparationProgress | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<PreparationProgress>;
  if (
    typeof item.accountId !== "string" ||
    !Number.isSafeInteger(item.preparationId) ||
    (item.preparationId ?? 0) <= 0 ||
    ![...stages.map(([phase]) => phase), "failed", "cancelled"].includes(
      item.phase ?? "",
    ) ||
    typeof item.message !== "string" ||
    item.message.length > 2000 ||
    !Number.isFinite(item.elapsedMs) ||
    (item.elapsedMs ?? -1) < 0 ||
    !Number.isFinite(item.timeoutMs) ||
    (item.timeoutMs ?? 0) <= 0 ||
    !(item.sessionId === null || typeof item.sessionId === "string")
  )
    return null;
  return item as PreparationProgress;
}

export default function ClientPreparation({
  progress,
  startedAt,
  onCancel,
}: {
  progress: PreparationProgress | null;
  startedAt: number;
  onCancel: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.floor(
    Math.max(progress?.elapsedMs ?? 0, now - startedAt, 0) / 1000,
  );
  const current = stages.findIndex(
    ([phase]) => phase === (progress?.phase ?? "resolving"),
  );
  return (
    <section
      role="status"
      aria-label="Roblox connection"
      className="overflow-hidden rounded-[var(--content-radius)] border border-[var(--accent-color)]/30 bg-[var(--color-surface)]"
    >
      <div className="flex items-center gap-3 p-3">
        <LoaderCircle
          size={19}
          className="shrink-0 animate-spin text-[var(--accent-color-text)]"
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {progress?.message ?? "Checking the account and game destination…"}
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            {seconds}s / {Math.round((progress?.timeoutMs ?? 120000) / 1000)}s
          </p>
        </div>
        <Button
          aria-label="Cancel start"
          size="sm"
          variant="ghost"
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
      <ol
        aria-label="Connection stages"
        className="flex flex-wrap gap-x-4 gap-y-2 border-t border-[var(--color-border)] bg-[var(--color-surface-muted)] px-3 py-2"
      >
        {stages.map(([phase, label], index) => (
          <li
            key={phase}
            aria-current={index === current ? "step" : undefined}
            className={`inline-flex items-center gap-1.5 text-2xs ${index === current ? "text-[var(--accent-color-text)] font-medium" : "text-[var(--color-text-muted)]"}`}
          >
            {index < current ? (
              <Check size={12} />
            ) : (
              <span className="grid h-4 w-4 place-items-center rounded-full border border-current text-3xs">
                {index + 1}
              </span>
            )}
            {label}
          </li>
        ))}
      </ol>
    </section>
  );
}
