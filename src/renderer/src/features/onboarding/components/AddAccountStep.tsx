import { api } from "@renderer/api";
import { Tabs } from "@renderer/components/UI/navigation/Tabs";
import { Account, AccountStatus } from "@renderer/types";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, Cookie, Loader2, LogIn } from "lucide-react";
import React, { useRef, useState } from "react";
import {
  isRobloxLoginCancelled,
  normalizeImportCredential,
  throwIfImportCancelled,
} from "../../auth/accountImport";
import { useAccountsManager } from "../../auth/api/useAccounts";
interface AddAccountStepProps {
  onAccountAdded: () => void;
  onSkip: () => void;
}
const requestRobloxLoginCookie = (): Promise<string> =>
  api.openRobloxLoginWindow();
const AddAccountStep: React.FC<AddAccountStepProps> = ({
  onAccountAdded,
  onSkip,
}) => {
  const { addAccount } = useAccountsManager();
  const mounted = useRef(true);
  const activeOperation = useRef<AbortController | null>(null);
  const completionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeOperation.current?.abort();
      if (completionTimer.current) clearTimeout(completionTimer.current);
    };
  }, []);
  const [method, setMethod] = useState<"cookie" | "browser">("browser");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [cookie, setCookie] = useState("");
  const [isCookieBlurred, setIsCookieBlurred] = useState(true);
  React.useEffect(() => {
    if (method === "browser") {
      setError(null);
    }
  }, [method]);
  const beginOperation = () => {
    if (activeOperation.current || !mounted.current) return null;
    const controller = new AbortController();
    activeOperation.current = controller;
    setError(null);
    setIsLoading(true);
    return controller;
  };
  const finishOperation = (controller: AbortController) => {
    if (activeOperation.current === controller) activeOperation.current = null;
    if (mounted.current) setIsLoading(false);
  };
  const reportImportError = (error: unknown, controller: AbortController) => {
    if (!mounted.current || controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : "";
    if (isRobloxLoginCancelled(error))
      setError("Login window closed before completing sign-in.");
    else if (message.startsWith("Invalid cookie format"))
      setError(
        "Invalid cookie format. Paste the complete .ROBLOSECURITY cookie.",
      );
    else if (message.startsWith("Account already saved"))
      setError(
        "This account is already saved. Continue or skip this step; refresh its sign-in from Accounts when needed.",
      );
    else
      setError(
        "Could not save the account. Complete Roblox sign-in, check your connection, and try again.",
      );
  };
  const handleBrowserLogin = async () => {
    const controller = beginOperation();
    if (!controller) return;
    try {
      const cookieValue = await requestRobloxLoginCookie();
      throwIfImportCancelled(controller.signal);
      await addAccountFromCookie(cookieValue, "browser", controller.signal);
    } catch (error) {
      reportImportError(error, controller);
    } finally {
      finishOperation(controller);
    }
  };
  const handleCookieSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cookie.trim()) return;
    const controller = beginOperation();
    if (!controller) return;
    try {
      await addAccountFromCookie(cookie, "cookie", controller.signal);
    } catch (error) {
      reportImportError(error, controller);
    } finally {
      finishOperation(controller);
    }
  };
  const addAccountFromCookie = async (
    cookieValue: string,
    importedVia: "browser" | "cookie",
    signal: AbortSignal,
  ) => {
    throwIfImportCancelled(signal);
    const credential = normalizeImportCredential(cookieValue);
    const data = await api.validateCookie(credential);
    throwIfImportCancelled(signal);
    const avatarUrl = await api.getAvatarUrl(String(data.id)).catch(() => "");
    throwIfImportCancelled(signal);
    let isPremium = false;
    try {
      const details = await api.getExtendedUserDetails(
        credential,
        Number(data.id),
      );
      isPremium = details?.isPremium ?? false;
    } catch {
      // Optional public details must not block a verified account import.
    }
    throwIfImportCancelled(signal);
    const newAccount: Account = {
      id: String(data.id),
      displayName: data.displayName,
      username: data.name,
      userId: String(data.id),
      cookie: credential,
      cookieInvalid: false,
      status: AccountStatus.Offline,
      importedVia,
      avatarUrl,
      isPremium,
      lastActive: "",
      robuxBalance: 0,
      friendCount: 0,
      followerCount: 0,
      followingCount: 0,
      notes: "",
      joinDate: data.created,
      age: data.age,
    };
    await addAccount(newAccount, { signal });
    if (!mounted.current || signal.aborted) return;
    setSuccess(true);
    completionTimer.current = setTimeout(() => {
      if (mounted.current && !signal.aborted) onAccountAdded();
    }, 500);
  };
  if (success) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="flex flex-col items-center justify-center py-12"
      >
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{
            type: "spring",
            stiffness: 300,
            damping: 20,
            delay: 0.1,
          }}
          className="w-20 h-20 rounded-full bg-emerald-500/20 flex items-center justify-center mb-6"
        >
          <Check className="w-10 h-10 text-emerald-500" />
        </motion.div>
        <h3 className="text-xl font-semibold text-[var(--color-text-primary)] mb-2">
          Account Added!
        </h3>
        <p className="text-[var(--color-text-secondary)] text-sm">
          Continuing to next step...
        </p>
      </motion.div>
    );
  }
  return (
    <div className="space-y-6">
      <Tabs
        tabs={[
          { id: "cookie", label: "Cookie", icon: Cookie },
          { id: "browser", label: "Login / Code", icon: LogIn },
        ]}
        activeTab={method}
        onTabChange={(tabId) => {
          if (isLoading) return;
          setError(null);
          setMethod(tabId as "cookie" | "browser");
        }}
        layoutId="onboardingAddAccountTab"
        tabClassName="pressable"
        className="-mx-6"
      />

      <AnimatePresence mode="wait">
        {method === "cookie" && (
          <motion.div
            key="cookie"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
          >
            <form onSubmit={handleCookieSubmit} className="space-y-4">
              <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg p-3 flex gap-3 items-start">
                <AlertTriangle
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
                  <button
                    type="button"
                    onClick={() => setIsCookieBlurred((prev) => !prev)}
                    className="pressable text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] transition-colors"
                  >
                    {isCookieBlurred ? "Show" : "Hide"}
                  </button>
                </div>
                <textarea
                  id="cookieInput"
                  value={cookie}
                  onChange={(e) => setCookie(e.target.value)}
                  disabled={isLoading}
                  placeholder="_|WARNING:-DO-NOT-SHARE-THIS..."
                  className="w-full bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-4 py-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--color-border-strong)] focus:border-[var(--accent-color)] transition-all min-h-[100px] resize-none font-mono disabled:opacity-50"
                  style={
                    isCookieBlurred
                      ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties)
                      : undefined
                  }
                />
              </div>

              {error && (
                <p role="alert" className="text-sm text-red-400 text-center">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={!cookie.trim() || isLoading}
                className="pressable w-full flex items-center justify-center gap-2 bg-[var(--accent-color)] hover:bg-[var(--accent-color-muted)] text-[var(--accent-color-foreground)] font-bold py-3 rounded-lg transition-colors border border-[var(--accent-color-border)] shadow-[0_5px_20px_var(--accent-color-shadow)] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Cookie size={18} />
                )}
                <span>{isLoading ? "Importing..." : "Import Account"}</span>
              </button>
            </form>
          </motion.div>
        )}

        {method === "browser" && (
          <motion.div
            key="browser"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="space-y-4"
          >
            <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg p-4 text-sm text-blue-100/90">
              <p>
                We&apos;ll open the official Roblox login page inside a
                sandboxed window. The session cookie will be captured securely.
              </p>
            </div>

            <div className="space-y-2 text-sm text-[var(--color-text-secondary)]">
              <p className="text-[var(--color-text-secondary)] font-medium">
                How it works
              </p>
              <ul className="list-decimal list-inside space-y-1">
                <li>
                  Click &quot;Open Roblox Login&quot; to launch the official
                  page.
                </li>
                <li>Sign in inside the new window.</li>
                <li>
                  Once Roblox finishes, we import the account automatically.
                </li>
              </ul>
            </div>

            {error && (
              <div
                role="alert"
                className="text-sm text-red-400 text-center bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2"
              >
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleBrowserLogin}
              disabled={isLoading}
              className="pressable w-full flex items-center justify-center gap-2 bg-[var(--accent-color)] hover:bg-[var(--accent-color-muted)] text-[var(--accent-color-foreground)] font-bold py-3 rounded-lg transition-colors border border-[var(--accent-color-border)] shadow-[0_5px_20px_var(--accent-color-shadow)] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <LogIn size={18} />
              )}
              <span>
                {isLoading ? "Waiting on Roblox..." : "Open Roblox Login"}
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="pt-4 border-t border-[var(--color-border)]">
        <button
          onClick={() => {
            activeOperation.current?.abort();
            onSkip();
          }}
          className="w-full text-center text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] transition-colors py-2"
        >
          Skip for now
        </button>
      </div>
    </div>
  );
};
export default AddAccountStep;
