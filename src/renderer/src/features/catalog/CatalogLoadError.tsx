import { RequestError } from "@renderer/api/transport";
import { Button } from "@renderer/components/UI/buttons/Button";
import { AlertCircle, RefreshCw } from "lucide-react";

export function CatalogLoadError({
  error,
  busy,
  onRetry,
}: {
  error: unknown;
  busy: boolean;
  onRetry: () => void;
}) {
  const status = error instanceof RequestError ? error.statusCode : undefined;
  const message =
    status === 429
      ? "Roblox is limiting catalog requests. Wait a moment, then retry."
      : status === 401 || status === 403
        ? "Roblox refused the catalog request. Retry, or sign in again if this continues."
        : "The catalog could not be loaded. Check your connection and try again.";
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <AlertCircle size={28} className="text-amber-400" />
      <p className="text-sm text-[var(--color-text-secondary)]">{message}</p>
      <Button variant="secondary" size="sm" disabled={busy} onClick={onRetry}>
        <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
        {busy ? "Retrying…" : "Retry catalog"}
      </Button>
    </div>
  );
}
