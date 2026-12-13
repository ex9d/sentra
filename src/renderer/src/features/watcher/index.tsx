import { resolvePrimaryAccount } from "@renderer/utils/primaryAccount";
import { invokeNative } from "@renderer/api/native";
import { api } from "@renderer/api";
import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import {
  Play,
  Square,
  Activity,
  MonitorPlay,
  Search,
  X,
  History,
  SlidersHorizontal,
  Stethoscope,
} from "lucide-react";
import AccountsMonitor from "./components/AccountsMonitor";
import WatcherTools from "./components/WatcherTools";
import WatcherEventLog from "./components/WatcherEventLog";
import { Button } from "@renderer/components/UI/buttons/Button";
import { useWatcher } from "./hooks/useWatcher";
import { useAccountsManager } from "@renderer/hooks/queries";
import { useLocalStorage } from "@renderer/hooks/useLocalStorage";
import { useSettings } from "@renderer/features/settings/api/useSettings";
import { WatcherSession } from "./hooks/useWatcher";
import { Tabs } from "@renderer/components/UI/navigation/Tabs";
import {
  ServerHistoryPanel,
  PerformancePanel,
  DiagnosticsPanel,
} from "./NativePanels";
import LaunchPresets from "./components/LaunchPresets";
import { findBatchServers } from "./launchBatchTargets";
import type { Account } from "@renderer/types";

interface BatchRow {
  accountId: string;
  userId: string;
  name: string;
  status: "Launched" | "Failed" | "Skipped" | "Not started";
  error?: string;
}

export default function WatcherTab({
  privacyMode,
  onBatchLaunchRequest,
}: {
  privacyMode?: boolean;
  onBatchLaunchRequest?: (callback: (path?: string) => void) => void;
}) {
  const { accounts = [] } = useAccountsManager();
  const { data: settings } = useSettings();
  const {
    sessions,
    events,
    removeSession,
    clearEvents,
    startWatching,
    stopWatching,
    config,
    updateConfig,
    currentStatus,
    reload,
    isWatching: isWatcherRunning,
  } = useWatcher();
  const [placeId, setPlaceId] = useLocalStorage<string>("watcher-place-id", "");
  const [privateServerLink, setPrivateServerLink] = useLocalStorage<string>(
    "watcher-private-server-link",
    "",
  );
  const [activePanel, setActivePanel] = useState("monitor");
  const [excludePrimary, setExcludePrimary] = useLocalStorage(
    "watcher-exclude-primary",
    false,
  );
  const [separateServers, setSeparateServers] = useLocalStorage(
    "watcher-separate-servers",
    false,
  );
  const [sameServer, setSameServer] = useLocalStorage(
    "watcher-same-server",
    false,
  );
  const serverMode = privateServerLink.trim()
    ? undefined
    : sameServer
      ? "same"
      : separateServers
        ? "separate"
        : undefined;
  const [isFindingServers, setIsFindingServers] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isQueueRunning, setIsQueueRunning] = useState(false);
  const [isCancellingQueue, setIsCancellingQueue] = useState(false);
  const [isTogglingWatcher, setIsTogglingWatcher] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [progress, setProgress] = useState<string | null>(null);
  const [batchRows, setBatchRows] = useState<BatchRow[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedAccountIds, setSelectedAccountIds] = useState<Set<string>>(
    new Set(),
  );
  const [requiresExplicitSelection, setRequiresExplicitSelection] =
    useState(false);
  const cancelLaunchRef = useRef(false);
  const launchInProgressRef = useRef(false);
  const launchRequestId = useRef(0);
  const mountedRef = useRef(true);
  const sessionsRef = useRef(sessions);
  const accountsRef = useRef(accounts);
  const privacyModeRef = useRef(privacyMode);
  const primaryAccountId = settings
    ? resolvePrimaryAccount(accounts, settings.primaryAccountId)?.id
    : undefined;
  const protectedAccount = excludePrimary ? primaryAccountId : undefined;
  const fallbackPrimaryId =
    !excludePrimary &&
    !requiresExplicitSelection &&
    selectedAccountIds.size === 0
      ? primaryAccountId
      : undefined;
  const fallbackPrimaryIdRef = useRef(fallbackPrimaryId);
  const protectedAccountRef = useRef(protectedAccount);
  const settingsReady = !excludePrimary || Boolean(settings);
  const settingsReadyRef = useRef(settingsReady);
  sessionsRef.current = sessions;
  accountsRef.current = accounts;
  privacyModeRef.current = privacyMode;
  fallbackPrimaryIdRef.current = fallbackPrimaryId;
  protectedAccountRef.current = protectedAccount;
  settingsReadyRef.current = settingsReady;
  const filteredAccounts = useMemo(() => {
    const search = privacyMode ? "" : query.trim().toLowerCase();
    return accounts.filter((account) => {
      const session = sessions.find((entry) => entry.accountId === account.id);
      if (
        filter === "active" &&
        session?.status !== "running" &&
        session?.status !== "restarting" &&
        session?.status !== "stopping"
      )
        return false;
      if (filter === "ended" && session?.status !== "crashed") return false;
      if (filter === "inactive" && session) return false;
      return (
        !search ||
        `${account.username} ${account.displayName ?? ""} ${account.userId ?? ""}`
          .toLowerCase()
          .includes(search)
      );
    });
  }, [accounts, sessions, privacyMode, query, filter]);
  const launchableAccounts = accounts.filter(
    (account) =>
      (selectedAccountIds.has(account.id) ||
        account.id === fallbackPrimaryId) &&
      account.id !== protectedAccount &&
      account.cookie &&
      !account.cookieInvalid &&
      !sessions.some((session) => session.accountId === account.id),
  );
  const usesPrimaryFallback = Boolean(
    fallbackPrimaryId && launchableAccounts.length,
  );
  const retryableRows = batchRows.filter(
    (row) =>
      row.status !== "Launched" &&
      row.accountId !== protectedAccount &&
      accounts.some(
        (account) =>
          account.id === row.accountId &&
          account.userId === row.userId &&
          account.cookie &&
          !account.cookieInvalid,
      ) &&
      !sessions.some((session) => session.accountId === row.accountId),
  );
  useEffect(() => {
    const ids = new Set(accounts.map((account) => account.id));
    setSelectedAccountIds((selected) => {
      const next = new Set([...selected].filter((id) => ids.has(id)));
      return next.size === selected.size ? selected : next;
    });
  }, [accounts]);
  useEffect(() => {
    mountedRef.current = true;
    cancelLaunchRef.current = false;
    return () => {
      mountedRef.current = false;
      cancelLaunchRef.current = true;
      launchRequestId.current += 1;
    };
  }, []);
  useEffect(() => {
    launchRequestId.current += 1;
  }, [
    placeId,
    privateServerLink,
    selectedAccountIds,
    serverMode,
    excludePrimary,
  ]);
  const eventLogEndRef = useRef<HTMLDivElement | null>(null);
  const handleToggleAccount = useCallback((accountId: string) => {
    setRequiresExplicitSelection(false);
    setSelectedAccountIds((prev) => {
      const next = new Set(prev);
      if (next.has(accountId)) next.delete(accountId);
      else if (next.size < 30) next.add(accountId);
      return next;
    });
  }, []);
  useEffect(() => {
    eventLogEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events]);
  const handleRelaunchSession = useCallback(
    async (session: WatcherSession) => {
      if (!mountedRef.current || launchInProgressRef.current) return;
      launchInProgressRef.current = true;
      setIsLaunching(true);
      try {
        await startWatching();
        if (!mountedRef.current) return;
        await invokeNative("session_action", {
          id: session.id,
          action: "restart",
        });
      } catch (error: any) {
        alert(
          privacyModeRef.current
            ? "Could not relaunch the hidden account."
            : `Error relaunching: ${error.message || "Unknown error"}`,
        );
      } finally {
        launchInProgressRef.current = false;
        setIsLaunching(false);
      }
    },
    [startWatching],
  );
  const handleRemoveSession = useCallback(
    async (sessionId: string) => {
      if (!confirm("Kill process and remove session?")) return;
      try {
        await removeSession(sessionId, true);
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : "The session action failed",
        );
      }
    },
    [removeSession],
  );
  const handleCloseAllSessions = useCallback(async () => {
    if (
      confirm(
        "Stop all tracked Roblox sessions? Untracked clients will not be touched.",
      )
    ) {
      for (const session of sessions) {
        try {
          await removeSession(session.id, true);
        } catch (error) {
          alert(
            privacyModeRef.current
              ? "Could not stop a hidden account's client."
              : error instanceof Error
                ? error.message
                : "The session action failed",
          );
        }
      }
    }
  }, [sessions, removeSession]);
  const handleStartAccount = useCallback(
    async (
      account: Account,
      skipSetLaunching = false,
      installPath?: string,
      jobId?: string,
      onFailure: (message: string) => void = setActionError,
    ) => {
      if (
        !mountedRef.current ||
        (!skipSetLaunching && launchInProgressRef.current)
      )
        return false;
      const currentAccount = accountsRef.current.find(
        (entry) => entry.id === account.id && entry.userId === account.userId,
      );
      if (
        !currentAccount ||
        sessionsRef.current.some((session) => session.accountId === account.id)
      )
        return false;
      account = currentAccount;
      if (!placeId) {
        alert("Please enter a Place ID first");
        return false;
      }
      if (
        !/^\d+$/.test(placeId.trim()) ||
        !Number.isSafeInteger(Number(placeId)) ||
        Number(placeId) <= 0
      ) {
        alert("Please enter a valid Place ID");
        return false;
      }
      if (!account.cookie || account.cookieInvalid) {
        alert("Refresh this account's sign-in before launching.");
        return false;
      }
      if (!skipSetLaunching) {
        launchInProgressRef.current = true;
        setIsLaunching(true);
        setActionError(null);
      }
      try {
        const privateServerTarget = privateServerLink.trim();
        const result = privateServerTarget
          ? await api.launchPrivateServer(
              account.cookie,
              Number(placeId),
              privateServerTarget,
              installPath,
            )
          : await api.launchGame(
              account.cookie,
              Number(placeId),
              jobId,
              undefined,
              installPath,
            );
        if (result?.success) return true;
        onFailure(
          `Roblox did not start for ${account.displayName || account.username}.`,
        );
        return false;
      } catch (error) {
        onFailure(
          `Error launching: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
        return false;
      } finally {
        if (!skipSetLaunching) {
          launchInProgressRef.current = false;
          setIsLaunching(false);
        }
      }
    },
    [placeId, privateServerLink],
  );
  const handleStartAccountClick = useCallback(
    (account: Account) => {
      if (!mountedRef.current || launchInProgressRef.current) return;
      const requestId = ++launchRequestId.current;
      let invoked = false;
      const launch = (path?: string) => {
        if (
          invoked ||
          requestId !== launchRequestId.current ||
          !mountedRef.current ||
          launchInProgressRef.current
        )
          return;
        invoked = true;
        void handleStartAccount(account, false, path);
      };
      if (onBatchLaunchRequest) {
        onBatchLaunchRequest(launch);
      } else {
        launch();
      }
    },
    [onBatchLaunchRequest, handleStartAccount],
  );
  const handleStopAccount = useCallback(
    async (session: WatcherSession) => {
      try {
        await removeSession(session.id);
      } catch (error) {
        alert(
          privacyModeRef.current
            ? "Could not untrack the hidden account's client."
            : error instanceof Error
              ? error.message
              : "The session action failed",
        );
      }
    },
    [removeSession],
  );
  const handleClearEvents = useCallback(async () => {
    if (!confirm("Clear all events?")) return;
    try {
      await clearEvents();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Could not clear events",
      );
    }
  }, [clearEvents]);
  const handleToggleWatcher = useCallback(async () => {
    setIsTogglingWatcher(true);
    setActionError(null);
    try {
      if (isWatcherRunning) {
        cancelLaunchRef.current = true;
        launchRequestId.current += 1;
        await stopWatching();
      } else {
        await startWatching();
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Could not update monitoring",
      );
    } finally {
      setIsTogglingWatcher(false);
    }
  }, [isWatcherRunning, startWatching, stopWatching]);
  const handleLaunchSelected = useCallback(async () => {
    if (!mountedRef.current || launchInProgressRef.current || !settingsReady)
      return;
    if (!placeId) return alert("Please enter a Place ID first");
    if (
      !/^\d+$/.test(placeId.trim()) ||
      !Number.isSafeInteger(Number(placeId)) ||
      Number(placeId) <= 0
    )
      return alert("Please enter a valid Place ID");
    const requestId = ++launchRequestId.current;
    let invoked = false;
    const launchGroup = async (installPath?: string) => {
      if (
        invoked ||
        requestId !== launchRequestId.current ||
        !mountedRef.current ||
        !settingsReadyRef.current ||
        launchInProgressRef.current ||
        cancelLaunchRef.current
      )
        return;
      invoked = true;
      if (selectedAccountIds.size > 30)
        return alert("Select at most 30 accounts");
      launchInProgressRef.current = true;
      setIsLaunching(true);
      setIsQueueRunning(true);
      setIsCancellingQueue(false);
      setActionError(null);
      setProgress(null);
      setBatchRows([]);
      let launched = 0;
      let attempted = 0;
      const isEligible = (account: Account) =>
        settingsReadyRef.current &&
        (!fallbackPrimaryId ||
          fallbackPrimaryIdRef.current === fallbackPrimaryId) &&
        account.id !== protectedAccountRef.current &&
        !sessionsRef.current.some(
          (session) => session.accountId === account.id,
        ) &&
        accountsRef.current.some(
          (entry) =>
            entry.id === account.id &&
            entry.userId === account.userId &&
            entry.cookie &&
            !entry.cookieInvalid,
        );
      const queue = launchableAccounts.filter(isEligible);
      const rows = new Map(
        launchableAccounts.map((account): [string, BatchRow] => [
          account.id,
          {
            accountId: account.id,
            userId: account.userId,
            name: account.displayName || account.username,
            status: isEligible(account) ? "Not started" : "Skipped",
          },
        ]),
      );
      let skipped = launchableAccounts.length - queue.length;
      try {
        if (queue.length === 0) {
          setProgress(
            fallbackPrimaryId
              ? "The primary account changed or is no longer ready to launch."
              : "No selected accounts are ready to launch.",
          );
          return;
        }
        let serverIds: string[] | undefined;
        if (serverMode) {
          setIsFindingServers(true);
          setProgress(
            serverMode === "same"
              ? `Finding one public server with room for ${queue.length} accounts…`
              : `Finding ${queue.length} open public servers…`,
          );
          const found = await findBatchServers(
            Number(placeId),
            queue.length,
            serverMode,
            () => cancelLaunchRef.current,
          );
          setIsFindingServers(false);
          if (!found || cancelLaunchRef.current) {
            setProgress("Cancelled before launching any accounts.");
            return;
          }
          serverIds = found;
        }
        await startWatching();
        for (const [index, account] of queue.entries()) {
          if (cancelLaunchRef.current) break;
          const row = rows.get(account.id)!;
          if (!isEligible(account)) {
            row.status = "Skipped";
            skipped++;
            continue;
          }
          setProgress(
            `Launching ${attempted + skipped + 1} of ${launchableAccounts.length}…`,
          );
          const success = await handleStartAccount(
            account,
            true,
            installPath,
            serverIds?.[index],
            (message: string) => {
              row.error = message;
            },
          );
          row.status = success ? "Launched" : "Failed";
          if (success) launched++;
          attempted++;
        }
        setProgress(
          `${cancelLaunchRef.current ? "Cancelled remaining launches. " : ""}${launched} launched${attempted > launched ? ` · ${attempted - launched} failed` : ""}${skipped ? ` · ${skipped} skipped` : ""}.`,
        );
      } catch (error) {
        if (cancelLaunchRef.current) {
          setProgress("Cancelled before launching any accounts.");
        } else {
          setProgress(null);
          setActionError(
            error instanceof Error
              ? error.message
              : "Could not prepare the launch queue",
          );
        }
      } finally {
        launchInProgressRef.current = false;
        if (mountedRef.current) {
          setBatchRows([...rows.values()]);
          setIsLaunching(false);
          setIsQueueRunning(false);
          setIsCancellingQueue(false);
          setIsFindingServers(false);
        }
      }
    };
    cancelLaunchRef.current = false;
    if (onBatchLaunchRequest) {
      onBatchLaunchRequest(launchGroup);
    } else {
      launchGroup();
    }
  }, [
    startWatching,
    placeId,
    handleStartAccount,
    selectedAccountIds,
    fallbackPrimaryId,
    onBatchLaunchRequest,
    launchableAccounts,
    serverMode,
    settingsReady,
  ]);
  return (
    <div className="h-full flex flex-col p-5 overflow-y-auto space-y-5 bg-[var(--color-background)]">
      <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-4 w-full">
        <div className="flex items-center gap-2.5">
          <MonitorPlay className="w-4 h-4 text-[var(--accent-color-text)]" />
          <h1 className="text-md font-bold tracking-tight text-[var(--color-text-primary)]">
            Account Watcher
          </h1>
        </div>
      </div>

      <Tabs
        tabs={[
          {
            id: "monitor",
            label: "Monitor",
            icon: MonitorPlay,
            badge: sessions.filter((session) => session.status === "running")
              .length,
            badgeVariant: "success",
          },
          { id: "history", label: "Server history", icon: History },
          { id: "profiles", label: "Performance", icon: SlidersHorizontal },
          { id: "diagnostics", label: "Diagnostics", icon: Stethoscope },
        ]}
        activeTab={activePanel}
        onTabChange={setActivePanel}
        layoutId="watcher-panels"
        className="w-full border border-[var(--color-border)] p-1.5"
        tabClassName="shrink-0 flex-1 py-2.5 whitespace-nowrap"
      />
      {activePanel === "history" && (
        <ServerHistoryPanel privacyMode={privacyMode} />
      )}
      {activePanel === "profiles" && <PerformancePanel />}
      {activePanel === "diagnostics" && <DiagnosticsPanel />}
      <div
        className={
          activePanel === "monitor"
            ? "flex min-h-0 flex-1 flex-col gap-5"
            : "hidden"
        }
        aria-hidden={activePanel !== "monitor"}
      >
        <div className="w-full flex flex-wrap items-center justify-between bg-[var(--color-surface)] border border-[var(--color-border)] p-2.5 rounded-xl shadow-sm gap-3">
          <div className="flex items-center gap-3 flex-1">
            <div className="flex items-center gap-2 bg-[var(--color-surface-strong)]/60 p-2 rounded-lg border border-[var(--color-border)]/60">
              <span className="text-3xs font-bold text-[var(--color-text-muted)] uppercase tracking-wider px-1">
                Accounts
              </span>
              <span className="bg-[var(--accent-color)]/20 text-[var(--accent-color-text)] text-xs px-2 py-0.5 rounded font-mono font-bold">
                {accounts.length}
              </span>
            </div>

            {sessions.some((session) => session.status === "running") && (
              <div className="flex items-center gap-2 bg-emerald-500/10 p-2 rounded-lg border border-emerald-500/20">
                <span className="text-3xs font-bold text-emerald-400 uppercase tracking-wider px-1">
                  Active
                </span>
                <span className="bg-emerald-500/30 text-emerald-400 text-xs px-2 py-0.5 rounded font-mono font-bold">
                  {
                    sessions.filter((session) => session.status === "running")
                      .length
                  }
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {accounts.length > 0 && (
              <>
                {(isWatcherRunning || sessions.length > 0) && (
                  <Button
                    onClick={handleToggleWatcher}
                    disabled={isTogglingWatcher || currentStatus !== "ready"}
                    variant="outline"
                    title="Pausing monitoring keeps existing clients running and pauses automatic rejoining."
                    className="h-10 px-3 rounded-lg text-xs gap-2"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>
                      {isWatcherRunning
                        ? "Pause monitoring"
                        : "Resume monitoring"}
                    </span>
                  </Button>
                )}
                <Button
                  onClick={handleLaunchSelected}
                  disabled={
                    isLaunching ||
                    isTogglingWatcher ||
                    currentStatus !== "ready" ||
                    !settingsReady ||
                    launchableAccounts.length === 0
                  }
                  title={
                    usesPrimaryFallback
                      ? "Launch the configured primary account."
                      : "Launch selected signed-in accounts that are not already tracked."
                  }
                  className="h-10 px-5 rounded-lg bg-[var(--accent-color)] hover:bg-[var(--accent-color)]/90 text-[var(--accent-color-foreground)] font-medium text-xs transition-all shadow-sm border-0 flex items-center gap-2"
                >
                  {isLaunching ? (
                    <Activity className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {usesPrimaryFallback
                      ? "Launch primary account"
                      : `Launch (${launchableAccounts.length})`}
                  </span>
                </Button>
              </>
            )}

            <Button
              onClick={() => {
                setRequiresExplicitSelection(false);
                setSelectedAccountIds(new Set());
              }}
              disabled={
                selectedAccountIds.size === 0 && !requiresExplicitSelection
              }
              variant="outline"
              className="h-10 px-3 rounded-lg border-[var(--color-border)] bg-[var(--color-surface-strong)]/40 hover:bg-[var(--color-surface-hover)] transition-all disabled:opacity-50 text-xs"
            >
              Clear
            </Button>
            {isQueueRunning && (
              <Button
                onClick={() => {
                  cancelLaunchRef.current = true;
                  setIsCancellingQueue(true);
                }}
                disabled={isCancellingQueue}
                variant="outline"
                className="h-10 px-3 text-xs"
                title="Stops the remaining queue after the current step completes."
              >
                Cancel queue
              </Button>
            )}
          </div>
        </div>

        {currentStatus === "error" && (
          <p role="alert" className="text-xs text-red-400">
            Could not load the watcher.{" "}
            <button type="button" onClick={reload} className="ml-1 underline">
              Retry
            </button>
          </p>
        )}
        {actionError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-xs text-red-400"
          >
            <span className="min-w-0 flex-1">
              {privacyMode
                ? "Watcher action failed. Turn off privacy mode to view details."
                : actionError}
            </span>
            <button
              type="button"
              aria-label="Dismiss watcher error"
              onClick={() => setActionError(null)}
            >
              <X size={14} />
            </button>
          </div>
        )}
        {(progress || isQueueRunning) && (
          <p role="status" className="text-xs text-[var(--color-text-muted)]">
            {isCancellingQueue
              ? isFindingServers
                ? "Cancellation requested. Waiting for the server lookup to finish."
                : "Cancellation requested. Waiting for the current launch to finish."
              : progress}
            {isQueueRunning && !isCancellingQueue && (
              <span className="ml-1">
                {isFindingServers
                  ? "Cancel queue stops after the current server lookup finishes."
                  : "Cancel queue skips remaining accounts after the current launch finishes."}
              </span>
            )}
          </p>
        )}
        {batchRows.length > 0 && (
          <section
            aria-label="Last batch results"
            className="rounded-xl border border-[var(--color-border)] p-3 text-xs text-[var(--color-text-secondary)]"
          >
            <details>
              <summary className="cursor-pointer font-semibold">
                Batch results ({batchRows.length})
              </summary>
              <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
                {batchRows.map((row, index) => (
                  <li key={row.accountId} className="min-w-0 break-words">
                    <span className="font-medium">
                      {privacyMode ? `Account ${index + 1}` : row.name}
                    </span>
                    <span className="text-[var(--color-text-muted)]">
                      {` · ${row.status}`}
                      {row.error && !privacyMode && ` · ${row.error}`}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
            {retryableRows.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                disabled={isLaunching || !settingsReady}
                className="mt-1 h-7 px-2 text-2xs"
                onClick={() => {
                  setRequiresExplicitSelection(true);
                  setSelectedAccountIds(
                    new Set(retryableRows.map((row) => row.accountId)),
                  );
                }}
                title="Select eligible accounts from the last batch. Use Launch to run them with the current settings."
              >
                Select accounts to retry ({retryableRows.length})
              </Button>
            )}
          </section>
        )}
        <WatcherTools
          hasClients={sessions.some((session) => session.status === "running")}
          config={config}
          onUpdateConfig={updateConfig}
          disabled={currentStatus !== "ready"}
          privacyMode={privacyMode}
        />

        <div className="w-full flex-1 flex flex-col min-h-0">
          <div className="grid h-full grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="bg-[var(--color-surface)]/30 border border-[var(--color-border)] rounded-xl overflow-hidden flex flex-col h-full min-h-[420px]">
              <div className="p-4 border-b border-[var(--color-border)] flex items-center justify-between bg-[var(--color-surface-strong)]/20">
                <h2 className="text-xs font-bold flex items-center gap-2 text-[var(--color-text-primary)] uppercase tracking-wider">
                  Active Sessions
                  <span className="bg-[var(--accent-color)]/10 text-[var(--accent-color-text)] text-3xs px-2 py-0.5 rounded font-mono font-bold">
                    {sessions.length} Tracked
                  </span>
                </h2>
                {sessions.length > 0 && (
                  <Button
                    onClick={handleCloseAllSessions}
                    disabled={isLaunching}
                    size="sm"
                    variant="ghost"
                    className="h-7 text-red-500 text-2xs hover:bg-red-500/5"
                  >
                    Stop All
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-border)] px-4 py-2.5">
                <label className="relative min-w-[150px] flex-1">
                  <Search
                    size={13}
                    className="pointer-events-none absolute left-2.5 top-2.5 text-[var(--color-text-muted)]"
                  />
                  <input
                    aria-label="Search watcher accounts"
                    value={privacyMode ? "" : query}
                    onChange={(event) => setQuery(event.target.value)}
                    disabled={privacyMode}
                    placeholder={
                      privacyMode
                        ? "Accounts hidden in privacy mode"
                        : "Search accounts…"
                    }
                    className="h-8 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] pl-8 pr-2 text-2xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-color)] focus:outline-none disabled:opacity-50"
                  />
                </label>
                <select
                  aria-label="Filter watcher accounts"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  className="h-8 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-2xs text-[var(--color-text-secondary)]"
                >
                  <option value="all">All accounts</option>
                  <option value="active">Active</option>
                  <option value="ended">Disconnected</option>
                  <option value="inactive">Not tracked</option>
                </select>
                <button
                  type="button"
                  disabled={!filteredAccounts.length || isLaunching}
                  title="Select up to 30 visible accounts. Existing selections are kept."
                  onClick={() =>
                    setSelectedAccountIds((selected) => {
                      const next = new Set(selected);
                      for (const account of filteredAccounts) {
                        if (next.size >= 30) break;
                        if (account.id === protectedAccount) continue;
                        next.add(account.id);
                      }
                      return next;
                    })
                  }
                  className="rounded-md px-2 py-1.5 text-2xs text-[var(--accent-color-text)] hover:bg-[var(--color-surface-hover)] disabled:opacity-40"
                >
                  Select visible
                </button>
                <span className="text-3xs text-[var(--color-text-muted)]">
                  {selectedAccountIds.size}/30 selected
                </span>
              </div>
              <div className="p-4 flex-1 overflow-y-auto">
                {accounts.length > 0 && !filteredAccounts.length ? (
                  <p className="py-10 text-center text-xs text-[var(--color-text-muted)]">
                    No accounts match your search and filter.
                  </p>
                ) : (
                  <AccountsMonitor
                    accounts={filteredAccounts}
                    sessions={sessions}
                    isWatcherRunning={isWatcherRunning}
                    isLaunching={isLaunching}
                    selectedAccountIds={selectedAccountIds}
                    onToggleAccount={handleToggleAccount}
                    onStartAccount={handleStartAccountClick}
                    onStopAccount={handleStopAccount}
                    onRelaunchSession={handleRelaunchSession}
                    onRemoveSession={handleRemoveSession}
                    privacyMode={privacyMode}
                  />
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3 min-h-0">
              <div className="bg-[var(--color-surface)]/30 border border-[var(--color-border)] rounded-xl overflow-hidden p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-primary)]">
                  Launch Config
                </h3>

                <div className="space-y-2">
                  <div>
                    <label
                      htmlFor="watcher-place-id"
                      className="text-3xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)] block mb-1"
                    >
                      Place ID <span className="text-red-400">*</span>
                    </label>
                    <input
                      id="watcher-place-id"
                      type="text"
                      disabled={isLaunching}
                      value={placeId}
                      onChange={(e) => setPlaceId(e.target.value)}
                      placeholder="123456789"
                      className="h-8 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-2xs font-medium text-[var(--color-text-primary)] transition-all placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-color)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-color-ring)]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="watcher-private-server"
                      className="text-3xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)] block mb-1 flex items-center justify-between"
                    >
                      <span>Private Server</span>
                      {privateServerLink && (
                        <button
                          onClick={() => setPrivateServerLink("")}
                          disabled={isLaunching}
                          className="text-3xs text-[var(--color-text-muted)] transition-colors hover:text-red-400"
                        >
                          clear
                        </button>
                      )}
                    </label>
                    <input
                      id="watcher-private-server"
                      type={privacyMode ? "password" : "text"}
                      disabled={isLaunching}
                      value={privateServerLink}
                      onChange={(e) => setPrivateServerLink(e.target.value)}
                      placeholder="Optional"
                      className="h-8 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-2xs text-[var(--color-text-primary)] transition-all placeholder:text-[var(--color-text-muted)]/40 focus:border-[var(--accent-color)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-color-ring)]"
                    />
                    {privateServerLink && (
                      <p className="mt-1 text-3xs text-[var(--color-text-muted)]">
                        Used for the next launch. Access is checked by Roblox.
                      </p>
                    )}
                  </div>
                </div>

                <fieldset
                  className="space-y-2 border-t border-[var(--color-border)] pt-2 text-2xs text-[var(--color-text-secondary)]"
                  disabled={isLaunching}
                >
                  <legend className="sr-only">Batch launch options</legend>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-[var(--accent-color)]"
                      checked={serverMode === "same"}
                      disabled={Boolean(privateServerLink.trim())}
                      onChange={(event) => {
                        setSameServer(event.target.checked);
                        if (event.target.checked) setSeparateServers(false);
                      }}
                    />
                    <span>Same public server</span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-[var(--accent-color)]"
                      checked={excludePrimary}
                      onChange={(event) =>
                        setExcludePrimary(event.target.checked)
                      }
                    />
                    <span>Skip primary account</span>
                  </label>
                  {protectedAccount &&
                    selectedAccountIds.has(protectedAccount) && (
                      <p className="pl-5 text-3xs text-[var(--color-text-muted)]">
                        The selected primary account is excluded from this
                        batch.
                      </p>
                    )}
                  {excludePrimary && !settingsReady && (
                    <p className="pl-5 text-3xs text-[var(--color-text-muted)]">
                      Waiting for the primary account setting.
                    </p>
                  )}
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-[var(--accent-color)]"
                      checked={serverMode === "separate"}
                      disabled={Boolean(privateServerLink.trim())}
                      onChange={(event) => {
                        setSeparateServers(event.target.checked);
                        if (event.target.checked) setSameServer(false);
                      }}
                    />
                    <span>Separate public servers</span>
                  </label>
                  <p className="pl-5 text-3xs text-[var(--color-text-muted)]">
                    {privateServerLink.trim()
                      ? "Available when the private server field is empty."
                      : serverMode === "same"
                        ? "Picks one public server with room for the batch. Roblox can fill those spots before launch."
                        : serverMode === "separate"
                          ? "Assigns each selected account a different open server for this place."
                          : "Choose how to assign public servers for this batch."}
                  </p>
                </fieldset>

                <LaunchPresets
                  accounts={accounts}
                  selectedIds={selectedAccountIds}
                  placeId={placeId}
                  privateServerTarget={privateServerLink}
                  disabled={isLaunching || currentStatus !== "ready"}
                  privacyMode={privacyMode}
                  onLoad={(preset, ids) => {
                    setPlaceId(String(preset.placeId));
                    setPrivateServerLink(preset.privateServerTarget);
                    setSelectedAccountIds(ids);
                    setRequiresExplicitSelection(true);
                    setProgress(null);
                    setBatchRows([]);
                    setActionError(null);
                  }}
                />
              </div>

              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--color-app-bg)] border border-[var(--color-border)] rounded-xl shadow-sm min-h-[200px]">
                <div className="flex shrink-0 items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2">
                  <h3 className="text-3xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                    Event Log
                  </h3>
                  <button
                    onClick={handleClearEvents}
                    disabled={currentStatus !== "ready"}
                    className="text-3xs font-bold text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text-secondary)]"
                  >
                    CLEAR
                  </button>
                </div>

                <div className="relative flex-1 overflow-y-auto p-3 font-mono text-3xs leading-relaxed">
                  {events.length === 0 ? (
                    <div className="absolute inset-0 flex items-center justify-center text-[var(--color-text-muted)]">
                      <span className="text-3xs">Waiting for events...</span>
                    </div>
                  ) : (
                    <>
                      <WatcherEventLog
                        events={
                          privacyMode
                            ? events.map((event) => ({
                                ...event,
                                username: "Hidden account",
                                message:
                                  "Session activity hidden in privacy mode.",
                                details: undefined,
                              }))
                            : events
                        }
                      />
                      <div ref={eventLogEndRef} />
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
