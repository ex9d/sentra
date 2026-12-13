import { api } from "@renderer/api";
import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Play,
  Trash2,
  Settings,
  Copy,
  Key,
  Clipboard,
  Sparkles,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { motion } from "framer-motion";
import { useNotificationTrayStore } from "../system/stores/useNotificationTrayStore";
import { sniperPreviewLimit } from "@renderer/api/sniperCompatibility";
import { SniperSettingsModal } from "./SniperSettingsModal";
interface SniperResult {
  valid: string[];
  counts: { valid: number; taken: number; censored: number };
  progress: number;
  status: "idle" | "running" | "paused" | "completed";
  currentLoop: number;
  totalLoops: number;
}
const emptyResults: SniperResult = {
  valid: [],
  counts: { valid: 0, taken: 0, censored: 0 },
  progress: 0,
  status: "idle",
  currentLoop: 0,
  totalLoops: 1,
};
export const SniperTab = ({ accountId }: { accountId?: string | null }) => {
  const [sessionId, setSessionId] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return sessionStorage.getItem("sniper_sessionId") || "";
    }
    return "";
  });
  const [usernameCount, setUsernameCount] = useState(0);
  const [results, setResults] = useState(emptyResults);
  const [fileName, setFileName] = useState<string>("");
  const [importProgress, setImportProgress] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState<boolean>(false);
  const [loopCount, setLoopCount] = useState<number>(1);
  const [checkInterval, setCheckInterval] = useState<number>(1000);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [autoGenerate, setAutoGenerate] = useState<boolean>(false);
  const [generatedAccounts, setGeneratedAccounts] = useState<any[]>([]);
  const [, setIsAddingToAccounts] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<AbortController | null>(null);
  const unsubscribersRef = useRef<Array<() => void>>([]);
  const addNotification = useNotificationTrayStore(
    (state) => state.addNotification,
  );
  const reportError = useCallback(
    (error: unknown) =>
      addNotification({
        type: "error",
        title: "Username Sniper",
        message: error instanceof Error ? error.message : String(error),
      }),
    [addNotification],
  );
  useEffect(() => {
    if (sessionId) {
      sessionStorage.setItem("sniper_sessionId", sessionId);
    } else {
      sessionStorage.removeItem("sniper_sessionId");
    }
  }, [sessionId]);
  useEffect(() => {
    void loadSniperAccounts();
    return () => importRef.current?.abort();
  }, []);
  const loadSniperAccounts = async () => {
    try {
      const result = await api.generator.sniperGetAccounts();
      if (result.success && result.accounts) {
        setGeneratedAccounts(result.accounts);
      }
    } catch (err) {
      console.error("[SniperTab] Failed to load sniper accounts:", err);
    }
  };
  useEffect(() => {
    const setupListeners = () => {
      unsubscribersRef.current.forEach((unsub) => {
        try {
          unsub();
        } catch {}
      });
      unsubscribersRef.current = [];
      const unsubscribeValid = api.sniper.onValid((data) => {
        if (data.sessionId !== sessionId) return;
        setResults((prev) => ({
          ...prev,
          valid:
            prev.valid.length < sniperPreviewLimit
              ? [...prev.valid, data.username]
              : prev.valid,
        }));
        if (autoGenerate) {
          void api.generator
            .createAccountWithUsername(data.username)
            .then((result) => {
              if (result.success && result.accountId) {
                void loadSniperAccounts();
              } else if (!result.success) reportError(new Error(result.error));
            })
            .catch(reportError);
        }
      });
      const unsubscribeProgress = api.sniper.onProgress((data) => {
        if (data.sessionId !== sessionId) return;
        setResults((prev) => ({
          ...prev,
          counts: data.counts,
          progress: (data.checked / data.total) * 100,
          currentLoop: data.loop,
          totalLoops: data.totalLoops,
        }));
      });
      const unsubscribeCompleted = api.sniper.onCompleted((data) => {
        if (data.sessionId !== sessionId) return;
        setResults((prev) => ({ ...prev, status: "completed" }));
      });
      const unsubscribeError = api.sniper.onError((data) => {
        if (data.sessionId !== sessionId) return;
        setResults((previous) => ({ ...previous, status: "paused" }));
        reportError(data.error || "Username validation failed");
      });
      unsubscribersRef.current = [
        unsubscribeValid,
        unsubscribeProgress,
        unsubscribeCompleted,
        unsubscribeError,
      ];
    };
    setupListeners();
    return () => {
      unsubscribersRef.current.forEach((unsub) => {
        try {
          unsub();
        } catch {}
      });
      unsubscribersRef.current = [];
    };
  }, [sessionId, autoGenerate, reportError]);
  const syncSessionState = useCallback(async () => {
    if (!sessionId) return;
    const { session } = await api.sniper.getSession(sessionId);
    if (!session) {
      setSessionId("");
      setUsernameCount(0);
      setFileName("");
      setResults(emptyResults);
      return;
    }
    setUsernameCount(session.usernameCount);
    setFileName(session.fileName ?? "");
    setResults({
      valid: session.valid,
      counts: session.counts,
      progress:
        (session.checked / (session.usernameCount * session.totalLoops)) * 100,
      status: session.status,
      currentLoop: session.currentLoop,
      totalLoops: session.totalLoops,
    });
  }, [sessionId]);
  useEffect(() => {
    if (sessionId) {
      void syncSessionState().catch(reportError);
    }
    const handleVisibilityChange = () => {
      if (!document.hidden && sessionId) {
        void syncSessionState().catch(reportError);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [sessionId, syncSessionState, reportError]);
  const handleFileSelect = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file || importRef.current) return;
    const attempt = new AbortController();
    importRef.current = attempt;
    setFileName(file.name);
    setImportProgress(0);
    try {
      const response = await api.sniper.createFileSession(
        file,
        loopEnabled,
        loopCount,
        checkInterval,
        attempt.signal,
        setImportProgress,
      );
      setUsernameCount(response.usernameCount);
      setSessionId(response.sessionId);
      setResults({ ...emptyResults, totalLoops: loopEnabled ? loopCount : 1 });
    } catch (error) {
      if (!attempt.signal.aborted) reportError(error);
      setFileName("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    } finally {
      importRef.current = null;
      setImportProgress(null);
    }
  };
  const handleStartSniper = async () => {
    if (!sessionId) return;
    try {
      setResults((prev) => ({ ...prev, status: "running" }));
      const response = await api.sniper.startSniper(sessionId, accountId);
      if (!response.success) reportError(response.error);
      await syncSessionState();
    } catch (error) {
      reportError(error);
      setResults((prev) => ({ ...prev, status: results.status }));
    }
  };
  const handlePauseSniper = async () => {
    if (!sessionId) return;
    try {
      const response = await api.sniper.pauseSession(sessionId);
      if (response.success) {
        setResults((prev) => ({ ...prev, status: "paused" }));
      }
    } catch (error) {
      console.error("Failed to pause sniper:", error);
    }
  };
  const handleStopSniper = async () => {
    if (!sessionId) return;
    try {
      const response = await api.sniper.stopSession(sessionId);
      if (response.success) await syncSessionState();
    } catch (error) {
      console.error("Failed to stop sniper:", error);
    }
  };
  const handleExportValid = async () => {
    if (results.valid.length === 0) return;
    const content = results.valid.join("\n");
    const element = document.createElement("a");
    element.setAttribute(
      "href",
      "data:text/plain;charset=utf-8," + encodeURIComponent(content),
    );
    element.setAttribute("download", "valid_usernames.txt");
    element.style.display = "none";
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };
  const handleClearSession = async () => {
    if (!sessionId) return;
    try {
      const response = await api.sniper.clearSession(sessionId);
      if (response.success) {
        setSessionId("");
        setUsernameCount(0);
        setResults(emptyResults);
        setFileName("");
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
      }
    } catch (error) {
      console.error("Failed to clear session:", error);
    }
  };
  const handleAddToAccounts = async (account: { id: string }) => {
    setIsAddingToAccounts(account.id);
    try {
      const saved = await api.getAccounts();
      if (!saved.some((entry) => entry.id === account.id))
        throw new Error(
          "This account is no longer in the vault. Sign in again to restore it.",
        );
      addNotification({
        type: "success",
        title: "Account saved",
        message: "This account is already available in Accounts.",
      });
    } catch (error) {
      reportError(error);
    } finally {
      setIsAddingToAccounts(null);
    }
  };
  const handleDeleteAccount = async (accountId: string) => {
    if (confirm("Delete this account?")) {
      try {
        const result = await api.generator.sniperRemoveAccount(accountId);
        if (result.success) {
          await loadSniperAccounts();
        } else {
          alert("Failed to delete account");
        }
      } catch (err) {
        console.error("[SniperTab] Failed to delete account:", err);
        alert("Failed to delete account");
      }
    }
  };
  const handleClearAllAccounts = async () => {
    if (confirm("Delete all generated accounts?")) {
      try {
        for (const account of generatedAccounts) {
          await api.generator.sniperRemoveAccount(account.id);
        }
        setGeneratedAccounts([]);
      } catch (err) {
        console.error("[SniperTab] Failed to clear accounts:", err);
      }
    }
  };
  const copyAccounts = async (accounts: { id: string; username: string }[]) => {
    try {
      const entries: string[] = [];
      for (const account of accounts) {
        const result = await api.generator.getCookie(account.id);
        entries.push(`${account.username}::${result.cookie}`);
      }
      await navigator.clipboard.writeText(entries.join("\n"));
    } catch (error) {
      reportError(error);
    }
  };
  const copyPassword = async (id: string) => {
    try {
      const result = await api.generator.getPassword(id);
      await navigator.clipboard.writeText(result.password);
    } catch (error) {
      reportError(error);
    }
  };
  const handleBulkCopy = () => copyAccounts(generatedAccounts);
  const isImporting = importProgress !== null;
  const hasMoreValid = results.counts.valid > results.valid.length;
  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto space-y-6 bg-[var(--color-background)]">
      <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-4 max-w-4xl mx-auto w-full">
        <div className="flex items-center gap-2.5">
          <Play className="w-4 h-4 text-[var(--accent-color-text)]" />
          <h1 className="text-md font-bold tracking-tight text-[var(--color-text-primary)]">
            Username Sniper
          </h1>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-4xl mx-auto flex items-center justify-between bg-[var(--color-surface)] border border-[var(--color-border)] p-2.5 rounded-xl shadow-sm gap-4"
      >
        <div className="flex items-center gap-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt"
            onChange={handleFileSelect}
            disabled={!!sessionId || isImporting}
            className="hidden"
          />
          <div
            onClick={() =>
              !sessionId && !isImporting && fileInputRef.current?.click()
            }
            className={`group cursor-pointer flex flex-col items-start gap-1 rounded-md px-3 py-2 transition ${sessionId || isImporting ? "opacity-60" : "hover:bg-[var(--color-surface-hover)]"}`}
          >
            <p className="text-sm font-semibold text-[var(--color-text-primary)]">
              {fileName || "Upload Username List (.txt)"}
            </p>
            <p
              className="text-xs text-[var(--color-text-muted)]"
              aria-live="polite"
            >
              {isImporting
                ? `Reading file… ${importProgress}%`
                : usernameCount > 0
                  ? `${usernameCount.toLocaleString()} usernames`
                  : "No file selected"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isImporting && (
            <Button onClick={() => importRef.current?.abort()} variant="ghost">
              Cancel Import
            </Button>
          )}
          {sessionId && results.status === "idle" && (
            <Button
              onClick={handleStartSniper}
              className="bg-[var(--accent-color)]"
            >
              Start Scan
            </Button>
          )}
          {sessionId && results.status === "running" && (
            <>
              <Button
                onClick={handlePauseSniper}
                variant="outline"
                className="text-amber-500"
              >
                Pause
              </Button>
              <Button
                onClick={handleStopSniper}
                variant="ghost"
                className="text-red-500"
              >
                Stop
              </Button>
            </>
          )}
          {sessionId && results.status === "paused" && (
            <>
              <Button
                onClick={handleStartSniper}
                variant="outline"
                className="text-emerald-500"
              >
                Resume
              </Button>
              <Button
                onClick={handleStopSniper}
                variant="ghost"
                className="text-red-500"
              >
                Stop
              </Button>
            </>
          )}
          {sessionId &&
            (results.status === "completed" || results.status === "idle") && (
              <Button onClick={handleClearSession} variant="ghost">
                Clear Session
              </Button>
            )}

          <Button
            onClick={() => setShowSettings((v) => !v)}
            variant="outline"
            disabled={isImporting}
          >
            <Settings className="w-4 h-4" />
          </Button>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="w-full max-w-4xl mx-auto flex-1 flex flex-col"
      >
        {results.status !== "idle" && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
            {[
              {
                label: "Valid",
                value: results.counts.valid.toLocaleString(),
                color: "text-emerald-500",
              },
              {
                label: "Taken",
                value: results.counts.taken.toLocaleString(),
                color: "text-amber-500",
              },
              {
                label: "Censored",
                value: results.counts.censored.toLocaleString(),
                color: "text-red-500",
              },
              {
                label: "Progress",
                value: `${results.progress.toFixed(0)}%`,
                color: "text-sky-500",
              },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-xl border p-3 bg-[var(--color-surface-strong)]"
              >
                <p className="text-3xs font-bold uppercase tracking-widest text-[var(--color-text-muted)]">
                  {s.label}
                </p>
                <p className={`mt-1 text-2xl font-black ${s.color}`}>
                  {s.value}
                </p>
              </div>
            ))}
          </div>
        )}

        {results.status === "running" && (
          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-strong)] p-4 mb-4">
            <div className="mb-2 flex items-center justify-between text-xs text-[var(--color-text-muted)]">
              <span className="flex items-center gap-1.5">
                <Loader2 size={12} className="animate-spin" /> Scanning... Loop{" "}
                {results.currentLoop}/{results.totalLoops}
              </span>
              <span>{results.progress.toFixed(1)}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-surface-muted)]">
              <div
                className="h-full rounded-full bg-[var(--accent-color)] transition-all duration-300"
                style={{ width: `${results.progress}%` }}
              />
            </div>
          </div>
        )}

        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl overflow-hidden flex flex-col h-full min-h-[240px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-primary)] flex items-center gap-2">
              <CheckCircle2 size={16} className="text-emerald-500" /> Valid
              Usernames{" "}
              <span className="text-3xs bg-[var(--accent-color-faint)] text-[var(--accent-color-text)] px-2 py-0.5 rounded ml-2">
                {results.counts.valid.toLocaleString()}
              </span>
            </h2>
            <div className="flex gap-2">
              <Button
                onClick={() =>
                  void navigator.clipboard.writeText(results.valid.join("\n"))
                }
                size="sm"
                variant="outline"
              >
                {hasMoreValid ? "Copy Shown" : "Copy All"}
              </Button>
              <Button onClick={handleExportValid} size="sm" variant="ghost">
                {hasMoreValid ? "Export Shown" : "Export"}
              </Button>
            </div>
          </div>

          {hasMoreValid && (
            <p className="mb-3 text-xs text-[var(--color-text-muted)]">
              Showing the first {results.valid.length} valid results.
            </p>
          )}
          {results.valid.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-[var(--color-text-muted)]">
              No valid usernames yet
            </div>
          ) : (
            <div className="overflow-y-auto space-y-2 max-h-[360px] pr-1">
              {results.valid.map((username, idx) => (
                <div
                  key={`${username}-${idx}`}
                  className="flex items-center justify-between rounded-lg border px-3 py-2 bg-[var(--color-surface)]"
                >
                  <div className="font-mono text-sm text-[var(--color-text-primary)] truncate">
                    {username}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() =>
                        void navigator.clipboard.writeText(username)
                      }
                      className="text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                    >
                      <Copy size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-strong)] p-4 mt-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="flex items-center gap-2 font-semibold text-[var(--color-text-primary)]">
              <Sparkles size={16} className="text-[var(--accent-color-text)]" />{" "}
              Generated Accounts{" "}
              <span className="ml-1 rounded-full bg-[var(--accent-color-faint)] px-2 py-0.5 text-xs font-bold text-[var(--accent-color-text)]">
                {generatedAccounts.length}
              </span>
            </h3>
            <div className="flex gap-2">
              {generatedAccounts.length > 0 && (
                <>
                  <Button onClick={handleBulkCopy} size="sm" variant="outline">
                    Bulk Copy
                  </Button>
                  <Button
                    onClick={handleClearAllAccounts}
                    size="sm"
                    variant="ghost"
                    className="text-red-500"
                  >
                    Clear All
                  </Button>
                </>
              )}
            </div>
          </div>

          {generatedAccounts.length === 0 ? (
            <div className="h-36 flex items-center justify-center text-[var(--color-text-muted)]">
              No generated accounts yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[360px] overflow-y-auto">
              {generatedAccounts.map((account) => (
                <div
                  key={account.id}
                  className="border rounded-lg p-3 flex flex-col justify-between bg-[var(--color-surface)]"
                >
                  <div className="truncate">
                    <div className="font-mono text-sm font-bold text-[var(--color-text-primary)] truncate">
                      {account.username}
                    </div>
                    <div className="text-3xs text-[var(--color-text-muted)] mt-1">
                      {account.cookieAvailable ? (
                        <span className="text-emerald-500">
                          ● Credentials available
                        </span>
                      ) : (
                        <span>○ No saved credentials</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 justify-end pt-3">
                    <button
                      onClick={() => void copyAccounts([account])}
                      className="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                    >
                      <Clipboard size={14} />
                    </button>
                    <button
                      onClick={() => void copyPassword(account.id)}
                      className="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                    >
                      <Key size={14} />
                    </button>
                    <button
                      onClick={() => void handleDeleteAccount(account.id)}
                      className="p-1 text-[var(--color-text-muted)] hover:text-red-500"
                    >
                      <Trash2 size={14} />
                    </button>
                    <Button
                      onClick={() => void handleAddToAccounts(account)}
                      size="sm"
                      variant="outline"
                    >
                      Add
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </motion.div>

      <SniperSettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        sessionId={!!sessionId}
        loopEnabled={loopEnabled}
        setLoopEnabled={setLoopEnabled}
        loopCount={loopCount}
        setLoopCount={setLoopCount}
        checkInterval={checkInterval}
        setCheckInterval={setCheckInterval}
        autoGenerate={autoGenerate}
        setAutoGenerate={setAutoGenerate}
      />
    </div>
  );
};
