import { useQueryClient } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { FullscreenGateExit } from "@renderer/features/fullscreen/FullscreenExit";
import { useFullscreen } from "@renderer/features/fullscreen/FullscreenProvider";
import { useNotificationTrayStore } from "@renderer/features/system/stores/useNotificationTrayStore";
import { Button } from "./UI/buttons/Button";
import { SentraLogo } from "./UI/icons/SentraLogo";
import WindowControls from "./UI/navigation/WindowControls";
import PinLockScreen from "./UI/security/PinLockScreen";
import {
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  invokeNative,
  isDesktop,
  onNativeEvent,
  type BatchProgress,
  type InstallationProgress,
  type NativeSession,
  type StorageStatus,
} from "../api/native";
import { setNativePlatform } from "../api/platform";
import {
  runtimeActions,
  useNativeDispatch,
  useNativeSelector,
} from "../stores/nativeStore";
export default function NativeRoot({ children }: { children: ReactNode }) {
  const dispatch = useNativeDispatch();
  const fullscreenActive = useFullscreen()?.active ?? false;
  const { bootstrap, error } = useNativeSelector((state) => state.runtime);
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const lastActivity = useRef(0);
  const loadSequence = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    try {
      const result = await invokeNative("bootstrap", {});
      if (sequence !== loadSequence.current) return;
      const sessions =
        result.storage.state === "ready"
          ? await invokeNative("sessions_get", {})
          : [];
      if (sequence !== loadSequence.current) return;
      setNativePlatform(result);
      dispatch(runtimeActions.initialized(result));
      if (result.storage.state === "ready")
        dispatch(runtimeActions.sessionsChanged(sessions));
    } catch (error) {
      if (sequence === loadSequence.current)
        dispatch(
          runtimeActions.failed(
            error instanceof Error
              ? error.message
              : "Native initialization failed",
          ),
        );
    }
  }, [dispatch]);
  useEffect(() => {
    let active = true;
    const stop = onNativeEvent((event) => {
      if (!active) return;
      if (event.name === "browser-account-mismatch") {
        useNotificationTrayStore.getState().addNotification({
          type: "warning",
          title: "Browser account changed",
          message:
            "The browser switched accounts and was closed. Your original saved account was not changed. Add the other account separately in Sentra.",
        });
      } else if (event.name === "browser-credential-updated") {
        useNotificationTrayStore.getState().addNotification({
          type: "warning",
          title: "Saved sign-in changed",
          message:
            "Sentra closed the browser that was using the previous sign-in. Reopen it to use the saved sign-in.",
        });
      } else if (event.name === "configuration-reset") {
        queries.clear();
        void load();
      } else if (event.name === "resync") {
        void load();
        void queries.invalidateQueries();
      } else if (event.name === "storage-changed") {
        loadSequence.current += 1;
        const status = event.payload as StorageStatus;
        dispatch(runtimeActions.storageChanged(status));
        if (status.state !== "ready") queries.clear();
        void load();
      } else if (event.name === "sessions-changed")
        dispatch(
          runtimeActions.sessionsChanged(event.payload as NativeSession[]),
        );
      else if (event.name === "batch-progress")
        dispatch(runtimeActions.batchChanged(event.payload as BatchProgress));
      else if (
        event.name === "installation-progress" &&
        (event.payload as InstallationProgress).stage === "completed"
      )
        void queries.invalidateQueries({
          queryKey: ["native", "installations"],
        });
      else if (
        event.name === "accounts-changed" ||
        event.name === "config-changed"
      )
        void queries.invalidateQueries();
    });
    void load();
    return () => {
      active = false;
      loadSequence.current += 1;
      stop();
    };
  }, [dispatch, load, queries]);
  useEffect(() => {
    if (!bootstrap) return;
    let active = true;
    let request = 0;
    const refresh = async () => {
      const currentRequest = ++request;
      const sequence = loadSequence.current;
      const status = await invokeNative("vault_status", {}).catch(() => null);
      if (
        !active ||
        !status ||
        request !== currentRequest ||
        sequence !== loadSequence.current
      )
        return;
      if (
        status.state !== bootstrap.storage.state ||
        status.configPath !== bootstrap.storage.configPath
      ) {
        loadSequence.current += 1;
        dispatch(runtimeActions.storageChanged(status));
        if (status.state !== "ready") queries.clear();
        void load();
      }
    };
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [bootstrap, dispatch, load, queries]);
  useEffect(() => {
    if (bootstrap?.storage.state !== "ready") return;
    const activity = () => {
      if (Date.now() - lastActivity.current < 30000) return;
      lastActivity.current = Date.now();
      void invokeNative("vault_activity", {}).catch(() => {});
    };
    window.addEventListener("pointerdown", activity, { passive: true });
    window.addEventListener("keydown", activity);
    return () => {
      window.removeEventListener("pointerdown", activity);
      window.removeEventListener("keydown", activity);
    };
  }, [bootstrap?.storage.state]);
  useEffect(() => {
    if (!bootstrap?.storage.lockoutSeconds) return;
    const timer = window.setInterval(() => {
      void invokeNative("vault_status", {})
        .then((status) => dispatch(runtimeActions.storageChanged(status)))
        .catch(() => {});
    }, 1000);
    return () => window.clearInterval(timer);
  }, [bootstrap?.storage.lockoutSeconds, dispatch]);
  const unlock = async (password: string) => {
    if (busy || bootstrap?.storage.lockoutSeconds) return;
    setBusy(true);
    setActionError(null);
    try {
      await invokeNative("vault_unlock", { password });
      await load();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Could not unlock this vault",
      );
      const status = await invokeNative("vault_status", {}).catch(() => null);
      if (status) dispatch(runtimeActions.storageChanged(status));
    } finally {
      setBusy(false);
    }
  };
  const recover = async (action: "reload" | "import" | "fresh") => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const path =
        action === "import"
          ? await invokeNative("file_pick", { purpose: "configImport" })
          : undefined;
      if (action === "import" && !path) return;
      await invokeNative("config_recover", { action, path: path ?? undefined });
      await load();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Configuration recovery failed",
      );
    } finally {
      setBusy(false);
    }
  };
  if (bootstrap?.storage.state === "ready" && !error)
    return (
      <MotionConfig reducedMotion="user">
        {children}
        {!fullscreenActive && <WindowControls />}
      </MotionConfig>
    );
  const locked = bootstrap?.storage.state === "locked";
  const recovery = bootstrap?.storage.state === "recovery";
  const status = bootstrap?.storage;
  const windowControls = (
    <>
      {!fullscreenActive && <WindowControls />}
      <FullscreenGateExit />
    </>
  );
  if (locked || (!bootstrap && !error))
    return (
      <>
        <PinLockScreen
          status={status}
          checking={!locked}
          busy={busy}
          error={actionError}
          onUnlock={unlock}
        />
        <div
          data-tauri-drag-region
          className="fixed inset-x-0 top-0 z-system h-[45px]"
        />
        {windowControls}
      </>
    );
  return (
    <main
      className="min-h-screen bg-[var(--color-app-bg,#0a0a0a)] text-[var(--color-text-primary,#ededed)] flex items-center justify-center p-8"
      aria-busy={busy}
    >
      <div data-tauri-drag-region className="fixed inset-x-0 top-0 h-[45px]" />
      {windowControls}
      <section className="w-full max-w-lg rounded-2xl border border-[var(--color-border,#252525)] bg-[var(--color-surface,#101010)] p-8 shadow-2xl">
        <div className="mb-8 flex items-center gap-2.5 text-[28px] font-bold tracking-tight">
          <SentraLogo className="h-11 w-11" />
          Sentra
        </div>
        {locked ? (
          <LockKeyhole
            size={28}
            className="mb-4 text-[var(--accent-color,#e05c1a)]"
          />
        ) : recovery || error ? (
          <ShieldAlert size={32} className="mb-4 text-amber-400" />
        ) : (
          <LoaderCircle
            size={32}
            className="mb-4 animate-spin text-[var(--accent-color,#e05c1a)]"
          />
        )}
        <h1 className="text-xl font-semibold">
          {locked
            ? "Unlock your account vault"
            : recovery
              ? "Your configuration needs attention"
              : error
                ? "Desktop connection unavailable"
                : "Starting Sentra"}
        </h1>
        <p className="mt-3 text-sm leading-6 text-zinc-400">
          {status?.notice ??
            (error ||
              "Loading native services and checking your existing configuration.")}
        </p>
        {!isDesktop() && (
          <p className="mt-4 text-sm text-zinc-300">
            This is the web frontend. Run{" "}
            <code className="rounded bg-black/30 px-1.5 py-1">npm run dev</code>{" "}
            from the project folder to start the native desktop app. No
            configuration is read or changed in this preview.
          </p>
        )}
        {recovery && (
          <>
            <p className="mt-4 text-sm text-zinc-300">
              {status?.canStartFresh
                ? "Nothing has been reset. Start fresh creates an empty configuration without a PIN. Renamed folders and older backups stay untouched. Choose a backup only if you want to restore its data and protection."
                : "Nothing has been reset. Correct the file and reload, or select a known configuration backup. Sentra preserves the current file before importing."}
            </p>
            <code className="mt-4 block break-all rounded-lg bg-black/20 p-3 text-xs text-zinc-400">
              {status?.configPath}
            </code>
            <div className="mt-5 flex flex-wrap gap-3">
              {status?.canStartFresh && (
                <Button disabled={busy} onClick={() => void recover("fresh")}>
                  Start fresh
                </Button>
              )}
              <Button
                disabled={busy}
                onClick={() => void recover("reload")}
                variant="outline"
              >
                Reload file
              </Button>
              <Button disabled={busy} onClick={() => void recover("import")}>
                Choose backup
              </Button>
            </div>
          </>
        )}
        {error && !locked && !recovery && (
          <Button
            onClick={() => void load()}
            variant="outline"
            className="mt-5 gap-2"
          >
            <RefreshCw size={14} />
            Retry connection
          </Button>
        )}
        {actionError && (
          <p role="alert" className="mt-4 text-sm text-red-300">
            {actionError}
          </p>
        )}
      </section>
    </main>
  );
}
