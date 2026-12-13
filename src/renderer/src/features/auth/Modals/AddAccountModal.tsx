import { api } from "@renderer/api";
import { NativeError } from "@renderer/api/native";
import { RequestError } from "@renderer/api/transport";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Dialog,
  DialogClose,
  DialogContent,
} from "@renderer/components/UI/dialogs/Dialog";
import { Tabs } from "@renderer/components/UI/navigation/Tabs";
import {
  Check,
  Cookie,
  Copy,
  Info,
  LogIn,
  Plus,
  ShieldAlert,
  Upload,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import {
  isRobloxLoginCancelled,
  type AccountImportMode,
  type AccountImportOptions,
  type AccountImportResult,
} from "../accountImport";
import { browserAuthError } from "../browserAuth";
interface AddAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (
    cookie: string,
    importedVia?: "browser" | "cookie" | "cookielist",
    options?: AccountImportOptions,
  ) => Promise<AccountImportResult | void> | AccountImportResult | void;
}
const requestRobloxLoginCookie = (): Promise<string> =>
  api.openRobloxLoginWindow();
const AddAccountModal: React.FC<AddAccountModalProps> = ({
  isOpen,
  onClose,
  onAdd,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const [importMode, setImportMode] = useState<AccountImportMode>("add");
  const [isStopping, setIsStopping] = useState(false);
  const activeOperation = useRef<AbortController | null>(null);
  const stopRequested = useRef(false);
  const openRef = useRef(isOpen);
  openRef.current = isOpen;
  const [method, setMethod] = useState<"cookie" | "bulk" | "browser">("cookie");
  const [cookie, setCookie] = useState("");
  const [isCookieBlurred, setIsCookieBlurred] = useState(true);
  const [bulkCookies, setBulkCookies] = useState("");
  const [isBulkCookiesBlurred, setIsBulkCookiesBlurred] = useState(true);
  const [bulkImportProgress, setBulkImportProgress] = useState<{
    current: number;
    total: number;
    failed: string[];
  } | null>(null);
  const [browserLoginStatus, setBrowserLoginStatus] = useState<
    "idle" | "waiting" | "saving" | "error"
  >("idle");
  const [pendingBrowserCredential, setPendingBrowserCredential] = useState<
    string | null
  >(null);
  const [browserLoginError, setBrowserLoginError] = useState("");
  const [copiedCookie, setCopiedCookie] = useState(false);
  const [importError, setImportError] = useState("");
  const [bulkResult, setBulkResult] = useState<{
    added: number;
    updated: number;
    notChecked: number;
    failed: number;
    duplicates: number;
    failedLines: number[];
  } | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
      activeOperation.current?.abort();
      activeOperation.current = null;
    },
    [],
  );
  const describeImportError = (error: unknown) => {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Invalid cookie format."))
      return "Invalid cookie format. Paste the complete .ROBLOSECURITY cookie.";
    if (
      [
        "Account already saved. Choose Refresh saved sign-ins to update its login without removing it.",
        "No saved account matches this Roblox user. Choose Add new accounts to import it separately.",
        "Multiple saved accounts have this Roblox user ID. Resolve the duplicate accounts before refreshing a sign-in.",
        "This local account ID belongs to a different Roblox user. No account was changed.",
      ].includes(message)
    )
      return message;
    return "Could not import this account. Check the cookie and your connection, then try again. Your input has been kept.";
  };
  useEffect(() => {
    activeOperation.current?.abort();
    activeOperation.current = null;
    stopRequested.current = false;
    setPendingBrowserCredential(null);
    setIsStopping(false);
    if (isOpen) {
      setImportMode("add");
      setIsLoading(false);
      setMethod("cookie");
      setBrowserLoginStatus("idle");
      setBrowserLoginError("");
      setIsCookieBlurred(true);
      setIsBulkCookiesBlurred(true);
      setBulkImportProgress(null);
      setBulkResult(null);
      setImportError("");
    } else {
      setCookie("");
      setBulkCookies("");
      setIsCookieBlurred(true);
      setIsBulkCookiesBlurred(true);
      setBrowserLoginStatus("idle");
      setBrowserLoginError("");
      setCopiedCookie(false);
    }
  }, [isOpen]);
  useEffect(() => {
    if (method !== "browser") {
      setBrowserLoginStatus("idle");
      setBrowserLoginError("");
    }
  }, [method]);
  const beginOperation = () => {
    if (activeOperation.current || !openRef.current) return null;
    const controller = new AbortController();
    activeOperation.current = controller;
    stopRequested.current = false;
    setIsStopping(false);
    setIsLoading(true);
    return controller;
  };
  const isCurrent = (controller: AbortController) =>
    activeOperation.current === controller &&
    !controller.signal.aborted &&
    openRef.current;
  const finishOperation = (controller: AbortController) => {
    if (activeOperation.current !== controller) return;
    activeOperation.current = null;
    if (openRef.current) setIsLoading(false);
  };
  const handleBrowserLogin = async () => {
    const controller = beginOperation();
    if (!controller) return;
    setBrowserLoginError("");
    setBrowserLoginStatus(pendingBrowserCredential ? "saving" : "waiting");
    let captured = false;
    try {
      const cookieValue =
        pendingBrowserCredential ?? (await requestRobloxLoginCookie());
      if (!isCurrent(controller)) return;
      captured = true;
      setPendingBrowserCredential(cookieValue);
      setBrowserLoginStatus("saving");
      await onAdd(cookieValue, "browser", {
        mode: importMode,
        signal: controller.signal,
      });
      if (isCurrent(controller)) {
        setPendingBrowserCredential(null);
        onClose();
      }
    } catch (error) {
      if (!isCurrent(controller)) return;
      if (
        (error instanceof NativeError &&
          ["AUTHENTICATION", "LOCKED"].includes(error.code)) ||
        (error instanceof RequestError && error.statusCode === 401)
      )
        setPendingBrowserCredential(null);
      setBrowserLoginStatus("error");
      setBrowserLoginError(
        isRobloxLoginCancelled(error)
          ? "Login window closed before completing sign-in."
          : browserAuthError(
              error,
              captured
                ? "Sign-in could not be completed. Try again."
                : "The Roblox login did not finish. Complete sign-in and try again.",
            ),
      );
    } finally {
      finishOperation(controller);
    }
  };
  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkCookies.trim()) return;
    const controller = beginOperation();
    if (!controller) return;
    const seen = new Set<string>();
    let duplicates = 0;
    const entries = bulkCookies
      .split("\n")
      .map((value, index) => ({ value: value.trim(), line: index + 1 }))
      .filter(({ value }) => {
        if (!value) return false;
        if (seen.has(value)) {
          duplicates++;
          return false;
        }
        seen.add(value);
        return true;
      });
    setImportError("");
    setBulkResult(null);
    setBulkImportProgress({ current: 0, total: entries.length, failed: [] });
    const failed: typeof entries = [];
    let added = 0;
    let updated = 0;
    let processed = 0;
    try {
      for (const entry of entries) {
        if (!isCurrent(controller) || stopRequested.current) break;
        try {
          const result = await onAdd(entry.value, "cookielist", {
            mode: importMode,
            signal: controller.signal,
          });
          if (!isCurrent(controller)) return;
          if (
            (result && result.kind === "updated") ||
            (!result && importMode === "refresh")
          )
            updated++;
          else added++;
        } catch {
          if (!isCurrent(controller)) return;
          failed.push(entry);
        }
        processed++;
        setBulkImportProgress({
          current: processed,
          total: entries.length,
          failed: failed.map((entry) => `Line ${entry.line}`),
        });
      }
      if (!isCurrent(controller)) return;
      const unprocessed = entries.slice(processed);
      setBulkResult({
        added,
        updated,
        notChecked: unprocessed.length,
        failed: failed.length,
        duplicates,
        failedLines: failed.map((entry) => entry.line),
      });
      // Retry must retain failures and unprocessed input while excluding saved accounts.
      setBulkCookies(
        [...failed, ...unprocessed].map((entry) => entry.value).join("\n"),
      );
    } finally {
      if (isCurrent(controller)) setBulkImportProgress(null);
      finishOperation(controller);
    }
  };
  const handleCookieSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cookie.trim()) return;
    const controller = beginOperation();
    if (!controller) return;
    setImportError("");
    try {
      await onAdd(cookie.trim(), "cookie", {
        mode: importMode,
        signal: controller.signal,
      });
      if (!isCurrent(controller)) return;
      setCookie("");
      onClose();
    } catch (error) {
      if (isCurrent(controller)) setImportError(describeImportError(error));
    } finally {
      finishOperation(controller);
    }
  };
  const handleGetCookie = async () => {
    const controller = beginOperation();
    if (!controller) return;
    setImportError("");
    try {
      const cookieValue = await requestRobloxLoginCookie();
      if (!isCurrent(controller)) return;
      setCookie(cookieValue);
      setIsCookieBlurred(true);
    } catch {
      if (isCurrent(controller))
        setImportError(
          "The Roblox login window did not return a session. Complete sign-in and try again.",
        );
    } finally {
      finishOperation(controller);
    }
  };
  const handleCopyCookie = async () => {
    if (cookie.trim()) {
      try {
        await navigator.clipboard.writeText(cookie);
        setCopiedCookie(true);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopiedCookie(false), 2000);
      } catch {
        setImportError("Could not copy the cookie to the clipboard.");
      }
    }
  };
  return (
    <Dialog
      isOpen={isOpen}
      onClose={() => {
        if (!isLoading) onClose();
      }}
    >
      <DialogContent className="w-full max-w-md bg-[var(--color-app-bg)] border border-[var(--color-border)] rounded-xl shadow-2xl overflow-hidden ring-1 ring-[var(--accent-color-ring)]">
        <div className="flex items-center justify-between p-4 border-b border-[var(--color-border)] bg-[var(--color-app-bg)]">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[var(--color-surface)] rounded-lg">
              {method === "bulk" ? (
                <Upload
                  size={20}
                  className="text-[var(--color-text-secondary)]"
                />
              ) : method === "cookie" ? (
                <Cookie
                  size={20}
                  className="text-[var(--color-text-secondary)]"
                />
              ) : (
                <LogIn
                  size={20}
                  className="text-[var(--color-text-secondary)]"
                />
              )}
            </div>
            <div>
              <h3 className="text-xl font-semibold text-[var(--color-text-primary)]">
                {importMode === "refresh" ? "Refresh Sign-in" : "Add Account"}
              </h3>
              <p className="text-sm text-[var(--color-text-muted)]">
                {method === "bulk"
                  ? "Bulk Import Cookies"
                  : method === "cookie"
                    ? "Import via Cookie"
                    : "Official Roblox Login"}
              </p>
            </div>
          </div>
          <DialogClose disabled={isLoading} />
        </div>

        <div className="flex justify-center px-6">
          <Tabs
            tabs={[
              { id: "cookie", label: "Single Cookie", icon: Cookie },
              { id: "bulk", label: "Bulk Import", icon: Upload },
              { id: "browser", label: "Login / Code", icon: LogIn },
            ]}
            activeTab={method}
            onTabChange={(tabId) =>
              !isLoading && setMethod(tabId as "cookie" | "bulk" | "browser")
            }
            layoutId="addAccountTabIndicator"
            tabClassName="pressable"
          />
        </div>

        <div className="p-6 max-h-[60vh] overflow-y-auto">
          <div className="mb-4 space-y-2">
            <label
              htmlFor="accountImportMode"
              className="text-sm font-medium text-[var(--color-text-secondary)]"
            >
              Import mode
            </label>
            <select
              id="accountImportMode"
              value={importMode}
              disabled={isLoading}
              onChange={(event) => {
                setImportMode(event.target.value as AccountImportMode);
                setImportError("");
                setBrowserLoginError("");
                setBulkResult(null);
              }}
              className="w-full h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] disabled:opacity-50"
            >
              <option value="add">Add new accounts</option>
              <option value="refresh">Refresh saved sign-ins</option>
            </select>
            {importMode === "refresh" && (
              <p className="text-xs text-[var(--color-text-muted)]">
                Updates only saved accounts with matching Roblox user IDs.
                Notes, account order, and saved preferences are kept.
              </p>
            )}
          </div>
          {importError && (
            <p
              role="alert"
              className="mb-4 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400"
            >
              {importError}
            </p>
          )}
          {method === "cookie" ? (
            <form onSubmit={handleCookieSubmit} className="space-y-4">
              <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg p-3 flex gap-3 items-start">
                <ShieldAlert
                  className="text-yellow-500 shrink-0 mt-0.5"
                  size={18}
                />
                <p className="text-sm text-yellow-200/80 leading-relaxed">
                  Your security is important. Cookies are processed locally and
                  encrypted.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="cookieInput"
                    className="text-sm font-medium text-[var(--color-text-secondary)]"
                  >
                    .ROBLOSECURITY Cookie
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setIsCookieBlurred((prev) => !prev)}
                      className="pressable text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] transition-colors"
                    >
                      {isCookieBlurred ? "Show" : "Hide"}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCookie}
                      disabled={!cookie.trim()}
                      className="pressable text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                    >
                      {copiedCookie ? (
                        <>
                          <Check size={14} /> Copied
                        </>
                      ) : (
                        <>
                          <Copy size={14} /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <textarea
                  id="cookieInput"
                  value={cookie}
                  onChange={(e) => setCookie(e.target.value)}
                  disabled={isLoading}
                  placeholder="_|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this-will-allow-someone-to-log-in-to-your-account-and-steal-your-ROBUX-and-items.|_..."
                  className="w-full bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-4 py-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--color-border-strong)] focus:border-[var(--accent-color)] transition-all min-h-[120px] resize-none font-mono disabled:opacity-50 disabled:cursor-not-allowed"
                  style={
                    isCookieBlurred
                      ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties)
                      : undefined
                  }
                  autoFocus
                />
              </div>

              <div className="pt-2 flex gap-3 justify-center">
                <Button
                  type="button"
                  onClick={handleGetCookie}
                  disabled={isLoading}
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                >
                  Get Cookie
                </Button>
                <Button
                  type="submit"
                  disabled={!cookie.trim() || isLoading}
                  variant="default"
                  size="sm"
                  className="flex-[2] flex items-center justify-center gap-2"
                >
                  <Plus size={18} />
                  <span>
                    {isLoading
                      ? "Saving..."
                      : importMode === "refresh"
                        ? "Refresh sign-in"
                        : "Import Account"}
                  </span>
                </Button>
              </div>
            </form>
          ) : method === "bulk" ? (
            <form onSubmit={handleBulkImport} className="space-y-4">
              <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg p-3 flex gap-3 items-start">
                <Info className="text-blue-400 shrink-0 mt-0.5" size={18} />
                <p className="text-sm text-blue-100/80 leading-relaxed">
                  Paste multiple cookies separated by new lines (one cookie per
                  line).
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="bulkInput"
                    className="text-sm font-medium text-[var(--color-text-secondary)]"
                  >
                    Cookies List
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsBulkCookiesBlurred((prev) => !prev)}
                    className="pressable text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] transition-colors"
                  >
                    {isBulkCookiesBlurred ? "Show" : "Hide"}
                  </button>
                </div>
                <textarea
                  id="bulkInput"
                  value={bulkCookies}
                  onChange={(e) => setBulkCookies(e.target.value)}
                  disabled={isLoading}
                  placeholder="Paste cookies here (one per line)..."
                  className="w-full bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-4 py-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--color-border-strong)] focus:border-[var(--accent-color)] transition-all min-h-[160px] resize-none font-mono disabled:opacity-50 disabled:cursor-not-allowed"
                  style={
                    isBulkCookiesBlurred
                      ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties)
                      : undefined
                  }
                  autoFocus
                />
              </div>

              {bulkResult && (
                <div
                  role="status"
                  className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-text-secondary)]"
                >
                  <p>
                    {importMode === "refresh"
                      ? `${bulkResult.updated} sign-ins updated`
                      : `${bulkResult.added} added`}
                    , {bulkResult.failed} failed
                    {bulkResult.notChecked
                      ? `, ${bulkResult.notChecked} not checked`
                      : ""}
                    {bulkResult.duplicates
                      ? `, ${bulkResult.duplicates} duplicate lines skipped`
                      : ""}
                    .
                  </p>
                  {(bulkResult.failed > 0 || bulkResult.notChecked > 0) && (
                    <p className="mt-1 text-[var(--color-text-muted)]">
                      {bulkResult.failed > 0
                        ? `Failed lines: ${bulkResult.failedLines.join(", ")}. `
                        : ""}
                      Only unsuccessful or unprocessed input remains for retry.
                    </p>
                  )}
                </div>
              )}
              {bulkImportProgress && (
                <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg p-4 space-y-2">
                  <p className="text-sm text-[var(--color-text-secondary)] font-medium">
                    Importing {bulkImportProgress.current} of{" "}
                    {bulkImportProgress.total}
                  </p>
                  <div className="w-full bg-[var(--color-surface-hover)] rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-blue-500 h-full transition-all duration-300"
                      style={{
                        width: `${(bulkImportProgress.current / bulkImportProgress.total) * 100}%`,
                      }}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isStopping}
                    onClick={() => {
                      stopRequested.current = true;
                      setIsStopping(true);
                    }}
                  >
                    {isStopping
                      ? "Stopping after this account…"
                      : "Stop import"}
                  </Button>
                </div>
              )}

              <div className="pt-2 flex gap-3 justify-center">
                <Button
                  type="button"
                  onClick={onClose}
                  disabled={isLoading}
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                >
                  {bulkResult ? "Done" : "Cancel"}
                </Button>
                <Button
                  type="submit"
                  disabled={!bulkCookies.trim() || isLoading}
                  variant="default"
                  size="sm"
                  className="flex-[2] flex items-center justify-center gap-2"
                >
                  <Upload size={18} />
                  <span>
                    {isLoading
                      ? `Importing... (${bulkImportProgress?.current || 0}/${bulkImportProgress?.total || 0})`
                      : bulkResult?.failed || bulkResult?.notChecked
                        ? "Retry remaining"
                        : importMode === "refresh"
                          ? "Refresh All"
                          : "Import All"}
                  </span>
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-6 text-left">
              <div className="bg-[var(--accent-color-faint)] border border-[var(--accent-color-border)] rounded-lg p-4 text-sm text-[var(--color-text-secondary)] flex items-start gap-3">
                <Info
                  size={18}
                  className="text-[var(--accent-color-text)] shrink-0 mt-0.5"
                />
                <p>
                  We&apos;ll open the official Roblox login page inside a
                  sandboxed window. The .ROBLOSECURITY cookie will be captured
                  directly from Roblox.
                </p>
              </div>
              <div className="space-y-2 text-sm text-[var(--color-text-secondary)]">
                <p className="text-[var(--color-text-secondary)] font-medium">
                  How it works
                </p>
                <ul className="list-decimal list-inside space-y-1">
                  <li>
                    Click &ldquo;Open Roblox Login&rdquo; to launch the official
                    page.
                  </li>
                  <li>Sign in inside the new window.</li>
                  <li>
                    {importMode === "refresh"
                      ? "Once Roblox finishes, we refresh the matching saved sign-in."
                      : "Once Roblox finishes, we import the account automatically."}
                  </li>
                </ul>
              </div>
              {browserLoginError && (
                <div
                  role="alert"
                  className="text-sm text-red-400 text-center bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2"
                >
                  {browserLoginError}
                </div>
              )}
              <div className="pt-2 flex gap-3 justify-center">
                <Button
                  type="button"
                  onClick={onClose}
                  disabled={isLoading}
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={handleBrowserLogin}
                  disabled={isLoading}
                  variant="default"
                  size="sm"
                  className="flex-[2] flex items-center justify-center gap-2"
                >
                  <LogIn size={18} />
                  <span>
                    {isLoading
                      ? browserLoginStatus === "saving"
                        ? "Saving account..."
                        : "Waiting on Roblox..."
                      : pendingBrowserCredential
                        ? "Retry account save"
                        : "Open Roblox Login"}
                  </span>
                </Button>
              </div>
              {browserLoginStatus === "waiting" && (
                <p className="text-sm text-[var(--color-text-secondary)] text-center">
                  Login window is open. Complete the Roblox sign-in to continue.
                </p>
              )}
              <p className="text-xs text-[var(--color-text-muted)] text-center">
                The login session stays on your device and is cleared after the
                cookie is captured.
              </p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
export default AddAccountModal;
