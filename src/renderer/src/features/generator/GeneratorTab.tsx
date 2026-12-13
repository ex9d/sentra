import { api } from "@renderer/api";
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useSyncExternalStore,
} from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Wand2,
  Trash2,
  Settings,
  Clipboard,
  Zap,
  Check,
  UserPlus,
  X,
} from "lucide-react";
import { useNotificationTrayStore } from "../system/stores/useNotificationTrayStore";
import { motion, AnimatePresence } from "framer-motion";
import { GeneratorSettingsModal } from "./GeneratorSettingsModal";
interface GeneratedAccountData {
  id: string;
  username: string;
  email?: string;
  birthDate?: string;
  createdAt: number;
}
interface GeneratorConfig {
  usernamePrefix: string;
  passwordLength: number;
  includeSpecialChars: boolean;
  selectedClient?: string;
  multiGenerateCount: number;
  autoSwapBrowser: boolean;
  birthDate?: string;
}
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "The operation could not complete";
export const GeneratorTab = () => {
  const [config, setConfig] = useState<GeneratorConfig>({
    usernamePrefix: "sentra_",
    passwordLength: 16,
    includeSpecialChars: true,
    selectedClient: "Chrome Desktop",
    multiGenerateCount: 1,
    autoSwapBrowser: false,
  });
  const [createdAccounts, setCreatedAccounts] = useState<
    GeneratedAccountData[]
  >([]);
  const [isCreating, setIsCreating] = useState(false);
  const hasPendingSignup = useSyncExternalStore(
    api.generator.subscribePendingSignup,
    api.generator.hasPendingSignup,
  );
  const [isLoadingConfig, setIsLoadingConfig] = useState(true);
  const [isConfigLoaded, setIsConfigLoaded] = useState(false);
  const [configLoadError, setConfigLoadError] = useState<string | null>(null);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState(true);
  const [historyLoadError, setHistoryLoadError] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<GeneratorConfig | null>(
    null,
  );
  const [isAddingToAccounts, setIsAddingToAccounts] = useState<string | null>(
    null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [generationProgress, setGenerationProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const cancelGenerationRef = useRef(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [customInputActive, setCustomInputActive] = useState(false);
  const creatingRef = useRef(false);
  const addNotification = useNotificationTrayStore(
    (state) => state.addNotification,
  );
  const reportError = (error: unknown) => {
    const message = errorMessage(error);
    setOperationError(message);
    addNotification({
      type: "error",
      title: "Generator",
      message,
    });
  };
  const loadConfig = useCallback(async () => {
    setIsLoadingConfig(true);
    try {
      const result = await api.generator.getConfig();
      if (result.success) {
        setConfig(result.config);
        setIsConfigLoaded(true);
        setConfigLoadError(null);
      }
    } catch (err) {
      setConfigLoadError(errorMessage(err));
    } finally {
      setIsLoadingConfig(false);
    }
  }, []);
  const loadAccounts = useCallback(async () => {
    setIsLoadingAccounts(true);
    try {
      const response = await api.generator.getAccounts();
      setCreatedAccounts((response?.accounts || []) as GeneratedAccountData[]);
      setHistoryLoadError(null);
    } catch (err) {
      setHistoryLoadError(errorMessage(err));
    } finally {
      setIsLoadingAccounts(false);
    }
  }, []);
  useEffect(() => {
    loadConfig();
    loadAccounts();
    return () => {
      cancelGenerationRef.current = true;
    };
  }, [loadConfig, loadAccounts]);
  const handleCancelGeneration = () => {
    cancelGenerationRef.current = true;
    setIsCancelling(true);
    addNotification({
      type: "info",
      title: "Stopping generation",
      message:
        "Close or finish the current Roblox sign-up window. No additional sign-ups will start.",
    });
  };
  const handleCreateAccount = async () => {
    if (creatingRef.current) return;
    const retryingSignup = api.generator.hasPendingSignup();
    if (!retryingSignup && !isConfigLoaded) return;
    const countToGenerate = retryingSignup ? 1 : config.multiGenerateCount;
    if (
      !Number.isInteger(countToGenerate) ||
      countToGenerate < 1 ||
      countToGenerate > 25
    ) {
      reportError(
        new Error(
          "Choose between 1 and 25 accounts. Each requires manual Roblox verification.",
        ),
      );
      return;
    }
    creatingRef.current = true;
    cancelGenerationRef.current = false;
    setIsCancelling(false);
    setIsCreating(true);
    setOperationError(null);
    setGenerationProgress({ current: 0, total: countToGenerate });
    addNotification({
      type: "info",
      title: retryingSignup ? "Retrying account save" : "Roblox sign-up",
      message: retryingSignup
        ? "Saving the completed signup without opening another signup window."
        : config.birthDate
          ? "Sentra fills the signup form and saves completed accounts. Complete Roblox verification if prompted."
          : "Enter your birth date in Roblox, or save it in Generator settings for autofill. Complete verification if prompted.",
    });
    try {
      if (!retryingSignup) await api.generator.updateConfig(config);
      for (
        let index = 0;
        index < countToGenerate && !cancelGenerationRef.current;
        index++
      ) {
        const result = await api.generator.createAccount();
        if (!result.success)
          throw new Error(result.error || "Account creation did not finish");
        if (cancelGenerationRef.current) break;
        await loadAccounts();
        setGenerationProgress({ current: index + 1, total: countToGenerate });
      }
    } catch (error) {
      if (!cancelGenerationRef.current || api.generator.hasPendingSignup())
        reportError(error);
    } finally {
      creatingRef.current = false;
      setIsCreating(false);
      setIsCancelling(false);
      setGenerationProgress(null);
      await loadAccounts();
    }
  };
  const handleDiscardSignup = () => {
    if (
      creatingRef.current ||
      !confirm(
        "Discard the pending signup save? The Roblox account is not deleted, but its session will no longer be available for retry here. You may need to sign in again.",
      )
    )
      return;
    try {
      api.generator.discardPendingSignup();
      setOperationError(null);
    } catch (error) {
      reportError(error);
    }
  };
  const handleAddToAccounts = async (account: GeneratedAccountData) => {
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
  const handleUpdateConfig = async () => {
    if (!settingsDraft || isSavingConfig) return;
    setIsSavingConfig(true);
    setOperationError(null);
    try {
      await api.generator.updateConfig(settingsDraft);
      setConfig(settingsDraft);
      setSettingsDraft(null);
    } catch (err) {
      reportError(err);
    } finally {
      setIsSavingConfig(false);
    }
  };
  const handleClearAccounts = async () => {
    if (
      confirm(
        "Clear generator history? Saved accounts will remain in Accounts.",
      )
    ) {
      try {
        await api.generator.clearAccounts();
        setCreatedAccounts([]);
      } catch (err) {
        reportError(err);
      }
    }
  };
  const triggerCopyFeedback = (id: string) => {
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };
  const handleBulkCopy = async () => {
    try {
      const bulkData: string[] = [];
      for (const account of createdAccounts) {
        const result = await api.generator.getCookie(account.id);
        bulkData.push(`${account.username}::${result.cookie}`);
      }
      await navigator.clipboard.writeText(bulkData.join("\n"));
      triggerCopyFeedback("bulk");
    } catch (err) {
      reportError(err);
    }
  };
  const presets = [1, 5, 10, 25];
  const isPresetSelected =
    presets.includes(config.multiGenerateCount) && !customInputActive;
  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto space-y-6 bg-[var(--color-background)]">
      <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-4 max-w-4xl mx-auto w-full">
        <div className="flex items-center gap-2.5">
          <Wand2 className="w-4 h-4 text-[var(--accent-color-text)]" />
          <h1 className="text-md font-bold tracking-tight text-[var(--color-text-primary)]">
            Account Generator
          </h1>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-4xl mx-auto flex flex-wrap items-center justify-between bg-[var(--color-surface)] border border-[var(--color-border)] p-2.5 rounded-xl shadow-sm gap-4"
      >
        <div className="flex items-center gap-1.5 bg-[var(--color-surface-strong)]/60 p-1 rounded-lg border border-[var(--color-border)]/60">
          <span className="text-3xs font-bold text-[var(--color-text-muted)] uppercase tracking-wider px-2">
            Batch
          </span>
          <div className="flex items-center gap-1">
            {presets.map((num) => (
              <button
                key={num}
                disabled={
                  isCreating ||
                  isSavingConfig ||
                  isLoadingConfig ||
                  !isConfigLoaded ||
                  hasPendingSignup
                }
                onClick={() => {
                  setCustomInputActive(false);
                  setConfig((prev) => ({ ...prev, multiGenerateCount: num }));
                }}
                className={`px-3 h-7 rounded-md text-xs font-mono font-bold transition-all ${
                  config.multiGenerateCount === num && !customInputActive
                    ? "bg-[var(--accent-color)] text-[var(--color-text-primary)] shadow-sm"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                }`}
              >
                {num}
              </button>
            ))}

            <div
              className={`flex items-center h-7 px-1.5 rounded-md transition-all ${
                customInputActive || !isPresetSelected
                  ? "bg-[var(--color-background)] border border-[var(--accent-color)]/30"
                  : "hover:bg-[var(--color-surface-hover)]"
              }`}
            >
              <input
                type="number"
                aria-label="Accounts per batch"
                disabled={
                  isCreating ||
                  isSavingConfig ||
                  isLoadingConfig ||
                  !isConfigLoaded ||
                  hasPendingSignup
                }
                min="1"
                max="25"
                placeholder="Custom"
                value={
                  customInputActive || !isPresetSelected
                    ? config.multiGenerateCount
                    : ""
                }
                onFocus={() => setCustomInputActive(true)}
                onChange={(e) => {
                  const val = parseInt(e.target.value) || 1;
                  setConfig((prev) => ({
                    ...prev,
                    multiGenerateCount: Math.min(25, Math.max(1, val)),
                  }));
                }}
                className="w-14 text-center bg-transparent border-0 text-xs font-mono font-bold focus:outline-none text-[var(--color-text-primary)] placeholder-[var(--color-text-muted)]/60 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isCreating ? (
            <>
              {generationProgress && (
                <span className="text-3xs font-mono text-[var(--color-text-muted)] tabular-nums">
                  {generationProgress.current}/{generationProgress.total}
                </span>
              )}
              <div className="w-3 h-3 rounded-full border-2 border-[var(--accent-color)]/20 border-t-[var(--accent-color)] animate-spin" />
              <Button
                onClick={handleCancelGeneration}
                disabled={isCancelling}
                className={`h-10 px-5 rounded-lg font-medium text-xs transition-all shadow-sm border-0 flex items-center gap-2 text-[var(--color-text-primary)] ${
                  isCancelling
                    ? "bg-red-800 opacity-60 cursor-not-allowed"
                    : "bg-red-600 hover:bg-red-500"
                }`}
              >
                <X className="w-3.5 h-3.5" />
                <span>{isCancelling ? "Cancelling..." : "Cancel"}</span>
              </Button>
            </>
          ) : (
            <Button
              onClick={handleCreateAccount}
              disabled={
                isSavingConfig ||
                (!hasPendingSignup && (isLoadingConfig || !isConfigLoaded))
              }
              className="h-10 px-5 rounded-lg bg-[var(--accent-color)] hover:bg-[var(--accent-color-muted)] text-[var(--color-text-primary)] font-medium text-xs transition-all shadow-sm border-0 flex items-center gap-2"
            >
              <Zap className="w-3.5 h-3.5 fill-white/10" />
              <span>
                {hasPendingSignup
                  ? "Retry account save"
                  : `Generate (${config.multiGenerateCount})`}
              </span>
            </Button>
          )}

          <Button
            onClick={() => setSettingsDraft(config)}
            aria-label="Generator settings"
            disabled={
              isCreating || isSavingConfig || isLoadingConfig || !isConfigLoaded
            }
            variant="outline"
            className="h-10 w-10 p-0 rounded-lg border-[var(--color-border)] bg-[var(--color-surface-strong)]/40 hover:bg-[var(--color-surface-hover)] transition-all disabled:opacity-50"
            title="Open Advanced Customization Panel"
          >
            <Settings className="w-3.5 h-3.5 text-[var(--color-text-muted)]" />
          </Button>
        </div>
      </motion.div>

      <div className="w-full max-w-4xl mx-auto space-y-3 text-xs text-[var(--color-text-secondary)]">
        {isLoadingConfig && <p role="status">Loading generator settings…</p>}
        {configLoadError && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 flex items-center justify-between gap-3"
          >
            <span>Could not load generator settings: {configLoadError}</span>
            <Button
              size="sm"
              variant="outline"
              disabled={isLoadingConfig}
              onClick={loadConfig}
            >
              Retry settings
            </Button>
          </div>
        )}
        {operationError && (
          <p role="alert" className="text-red-500">
            {operationError}
          </p>
        )}
        {hasPendingSignup && (
          <div className="rounded-lg border border-[var(--accent-color)]/30 bg-[var(--accent-color)]/5 p-3 space-y-2">
            <p>A completed signup is waiting to be saved.</p>
            <Button
              size="sm"
              variant="outline"
              disabled={isCreating}
              onClick={handleDiscardSignup}
            >
              Discard pending save
            </Button>
          </div>
        )}
        {isCreating && (
          <p role="status">
            {hasPendingSignup
              ? "Retrying the completed account save…"
              : isCancelling
                ? "Finish or close the current signup window. No further signups will start."
                : "Signup in progress…"}
          </p>
        )}
      </div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="w-full max-w-4xl mx-auto flex-1 flex flex-col"
      >
        <div className="bg-[var(--color-surface)]/30 border border-[var(--color-border)] rounded-xl overflow-hidden flex flex-col h-full min-h-[420px]">
          <div className="p-4 border-b border-[var(--color-border)] flex items-center justify-between bg-[var(--color-surface-strong)]/20">
            <h2 className="text-xs font-bold flex items-center gap-2 text-[var(--color-text-primary)] uppercase tracking-wider">
              Generated accounts
              <span className="bg-[var(--accent-color)]/10 text-[var(--accent-color-text)] text-3xs px-2 py-0.5 rounded font-mono font-bold">
                {createdAccounts.length} Units
              </span>
            </h2>
            {createdAccounts.length > 0 && (
              <div className="flex gap-2">
                <Button
                  onClick={handleBulkCopy}
                  size="sm"
                  variant="outline"
                  className="h-7 border-[var(--accent-color)]/20 text-[var(--accent-color-text)] text-2xs hover:bg-[var(--accent-color)]/5"
                >
                  {copiedId === "bulk" ? (
                    <Check className="w-3 h-3 mr-1 text-emerald-500" />
                  ) : (
                    <Clipboard className="w-3 h-3 mr-1" />
                  )}
                  Export account cookies
                </Button>
                <Button
                  onClick={handleClearAccounts}
                  disabled={isCreating}
                  size="sm"
                  variant="ghost"
                  className="h-7 text-red-500 text-2xs hover:bg-red-500/5"
                >
                  Clear history
                </Button>
              </div>
            )}
          </div>

          <div className="p-4 flex-1 overflow-y-auto">
            {historyLoadError && (
              <div
                role="alert"
                className="mb-4 flex items-center justify-between gap-3 text-xs text-red-500"
              >
                <span>
                  Could not load generator history: {historyLoadError}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isLoadingAccounts}
                  onClick={loadAccounts}
                >
                  Retry history
                </Button>
              </div>
            )}
            {isLoadingAccounts && (
              <p
                role="status"
                className="text-xs text-[var(--color-text-muted)]"
              >
                Loading generated accounts…
              </p>
            )}
            {!isLoadingAccounts &&
            !historyLoadError &&
            createdAccounts.length === 0 ? (
              <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-[var(--color-text-muted)] space-y-2">
                <Wand2 className="w-6 h-6 opacity-20" />
                <p className="text-xs font-medium">
                  Your completed signups will appear here and in Accounts.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <AnimatePresence>
                  {createdAccounts.map((account) => (
                    <motion.div
                      initial={{ opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.99 }}
                      key={account.id}
                      className="border border-[var(--accent-color)]/20 bg-[var(--accent-color)]/5 rounded-lg p-3 hover:border-[var(--accent-color)]/40 transition-colors flex flex-col gap-2.5 shadow-sm"
                    >
                      <div className="flex justify-between items-start">
                        <div className="truncate max-w-[75%]">
                          <div className="font-mono text-xs font-bold text-[var(--color-text-primary)] truncate">
                            {account.username}
                          </div>
                          <div className="text-3xs font-mono text-[var(--color-text-muted)] mt-0.5">
                            {new Date(account.createdAt).toLocaleTimeString()}
                          </div>
                        </div>

                        <div className="flex bg-[var(--color-background)] border border-[var(--color-border)] rounded p-0.5 gap-0.5">
                          <button
                            aria-label={`Copy account cookie for ${account.username}`}
                            title="Copy account cookie (sensitive)"
                            onClick={async () => {
                              try {
                                const cr = await api.generator.getCookie(
                                  account.id,
                                );
                                await navigator.clipboard.writeText(
                                  `${account.username}::${cr?.cookie || ""}`,
                                );
                                triggerCopyFeedback(account.id + "-all");
                              } catch (err) {
                                reportError(err);
                              }
                            }}
                            className="p-1 text-[var(--color-text-muted)] hover:text-[var(--accent-color-text)] rounded transition-colors"
                          >
                            {copiedId === account.id + "-all" ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <Clipboard className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex justify-between items-center pt-2 border-t border-[var(--color-border)]/40">
                        {account.birthDate ? (
                          <span className="text-3xs font-mono bg-[var(--color-background)] text-[var(--color-text-muted)] px-1.5 py-0.5 rounded border border-[var(--color-border)]">
                            {account.birthDate}
                          </span>
                        ) : (
                          <div />
                        )}

                        <div className="flex items-center gap-1.5">
                          <Button
                            onClick={() => handleAddToAccounts(account)}
                            disabled={isAddingToAccounts === account.id}
                            size="sm"
                            className="h-6 px-2.5 bg-emerald-500/10 hover:bg-emerald-600 text-emerald-600 dark:text-emerald-400 hover:text-[var(--color-text-primary)] border-0 text-3xs font-semibold rounded transition-colors flex items-center gap-1"
                          >
                            <UserPlus className="w-2.5 h-2.5" />
                            {isAddingToAccounts === account.id
                              ? "Importing..."
                              : "Saved in Accounts"}
                          </Button>
                          <button
                            aria-label={`Remove ${account.username} from generator history`}
                            disabled={isCreating}
                            onClick={async () => {
                              if (
                                confirm(
                                  `Remove "${account.username}" from generator history? The saved account will remain in Accounts.`,
                                )
                              ) {
                                try {
                                  await api.generator.deleteAccount(account.id);
                                  await loadAccounts();
                                } catch (error) {
                                  reportError(error);
                                }
                              }
                            }}
                            className="p-1 text-[var(--color-text-muted)] hover:text-red-500 hover:bg-red-500/10 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </div>
        </div>
      </motion.div>

      <GeneratorSettingsModal
        isOpen={settingsDraft !== null}
        onClose={() => setSettingsDraft(null)}
        config={settingsDraft ?? config}
        setConfig={setSettingsDraft}
        handleUpdateConfig={handleUpdateConfig}
        isSavingConfig={isSavingConfig}
      />
    </div>
  );
};
