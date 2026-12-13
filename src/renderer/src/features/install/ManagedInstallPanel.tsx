import {
  invokeNative,
  onNativeEvent,
  type InstallationProgress,
} from "@renderer/api/native";
import { nativeInput } from "@renderer/features/watcher/NativePanels";
import { Button } from "@renderer/components/UI/buttons/Button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Square } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
const progressKey = ["native", "installation-progress"];
export default function ManagedInstallPanel({
  publishedVersion,
}: {
  publishedVersion?: string;
}) {
  const queries = useQueryClient();
  const [version, setVersion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: progress, error: statusError } = useQuery({
    queryKey: progressKey,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: () =>
      invokeNative("installation_manage", {
        action: "status",
      }) as Promise<InstallationProgress | null>,
  });
  const running =
    pending ||
    Boolean(
      progress &&
      ["preparing", "downloading", "extracting", "verifying"].includes(
        progress.stage,
      ),
    );
  useEffect(
    () =>
      onNativeEvent((event) => {
        if (event.name !== "installation-progress") return;
        void queries.cancelQueries({ queryKey: progressKey });
        queries.setQueryData(progressKey, event.payload);
        if ((event.payload as InstallationProgress).stage === "completed")
          void queries.invalidateQueries({
            queryKey: ["native", "installations"],
          });
      }),
    [queries],
  );
  const install = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await invokeNative("installation_manage", { action: "install", version });
      await queries.invalidateQueries({ queryKey: progressKey });
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Installation could not start",
      );
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="space-y-4">
      <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">
        Roblox Player
      </h2>
      <p className="text-xs leading-5 text-[var(--color-text-muted)]">
        Install official packages into Sentra's own directory without replacing
        your existing client. Downloads can be several hundred megabytes. Older
        versions may no longer be accepted by Roblox.
      </p>
      <form onSubmit={install} className="space-y-4">
        <label className="block text-sm font-medium text-[var(--color-text-secondary)]">
          Version upload identifier
          <input
            className={`${nativeInput} mt-2`}
            required
            value={version}
            onChange={(event) => setVersion(event.target.value)}
            placeholder="version-0123456789abcdef"
            disabled={running}
          />
        </label>
        <div className="flex items-center justify-end gap-2">
          {publishedVersion && (
            <Button
              type="button"
              variant="outline"
              disabled={running}
              onClick={() => setVersion(publishedVersion)}
            >
              Use published release
            </Button>
          )}
          <Button
            type="submit"
            className="gap-2"
            disabled={running || !version.trim()}
          >
            <Download size={15} />
            Install
          </Button>
        </div>
      </form>
      {(error || statusError) && (
        <p role="alert" className="text-sm text-red-400">
          {error ?? statusError?.message}
        </p>
      )}
      {progress && (
        <div className="space-y-3 rounded-lg bg-[var(--color-surface-strong)] p-4">
          <p
            role={progress.stage === "failed" ? "alert" : "status"}
            className={`text-sm ${progress.stage === "failed" ? "text-red-400" : ""}`}
          >
            {progress.message}
          </p>
          {running && (
            <>
              <p className="text-xs text-[var(--color-text-muted)]">
                Package {progress.package} of {progress.totalPackages} ·{" "}
                {(progress.downloadedBytes / 1048576).toFixed(1)} MiB
                {progress.totalBytes
                  ? ` / ${(progress.totalBytes / 1048576).toFixed(1)} MiB`
                  : ""}
              </p>
              {progress.totalBytes && progress.stage === "downloading" ? (
                <progress
                  aria-label="Package download"
                  value={progress.downloadedBytes}
                  max={progress.totalBytes}
                  className="w-full accent-[var(--accent-color)]"
                />
              ) : (
                <progress
                  aria-label="Preparing installation"
                  className="w-full"
                />
              )}
              <Button
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={() =>
                  void invokeNative("installation_manage", {
                    action: "cancel",
                    id: progress.id,
                  }).catch((error) => setError(error.message))
                }
              >
                <Square size={14} />
                Cancel installation
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
