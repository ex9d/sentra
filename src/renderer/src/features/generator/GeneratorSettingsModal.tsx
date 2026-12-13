import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Settings2,
  Hash,
  KeyRound,
  Zap,
  MonitorSmartphone,
  Shield,
} from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import CustomCheckbox from "@renderer/components/UI/buttons/CustomCheckbox";
import { useMotionDuration } from "@renderer/lib/motion";
import { useEffect, useRef } from "react";
interface GeneratorConfig {
  usernamePrefix: string;
  passwordLength: number;
  includeSpecialChars: boolean;
  selectedClient?: string;
  multiGenerateCount: number;
  autoSwapBrowser: boolean;
  birthDate?: string;
}
interface GeneratorSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: GeneratorConfig;
  setConfig: (config: GeneratorConfig) => void;
  handleUpdateConfig: () => Promise<void>;
  isSavingConfig: boolean;
}
export const GeneratorSettingsModal = ({
  isOpen,
  onClose,
  config,
  setConfig,
  handleUpdateConfig,
  isSavingConfig,
}: GeneratorSettingsModalProps) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const motionDuration = useMotionDuration();
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSavingConfig) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKey);
    const frame = requestAnimationFrame(() => panelRef.current?.focus());
    return () => {
      document.removeEventListener("keydown", handleKey);
      cancelAnimationFrame(frame);
    };
  }, [isOpen, isSavingConfig, onClose]);
  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm"
            onClick={isSavingConfig ? undefined : onClose}
          />

          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Generator settings"
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.98, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 10 }}
            transition={{
              type: "spring",
              damping: 24,
              stiffness: 280,
              duration: motionDuration(0.3),
            }}
            className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 p-4"
          >
            <div className="flex flex-col overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-2xl">
              <div className="flex items-center justify-between border-b border-[var(--color-border)] px-4 py-3.5 bg-[var(--color-surface-strong)]/20">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--color-text-primary)]">
                  <Settings2 size={16} className="text-indigo-500" />
                  Generator settings
                </h2>
                <button
                  type="button"
                  aria-label="Close generator settings"
                  disabled={isSavingConfig}
                  onClick={onClose}
                  className="rounded-md p-1 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-4 space-y-4 max-h-[65vh] overflow-y-auto">
                <div className="space-y-1.5">
                  <label
                    htmlFor="generator-username-prefix"
                    className="flex items-center gap-2 text-3xs font-bold text-[var(--color-text-muted)] uppercase tracking-wider"
                  >
                    <Hash size={12} /> Username prefix
                  </label>
                  <input
                    id="generator-username-prefix"
                    type="text"
                    disabled={isSavingConfig}
                    maxLength={12}
                    value={config.usernamePrefix}
                    onChange={(e) =>
                      setConfig({ ...config, usernamePrefix: e.target.value })
                    }
                    className="w-full h-9 rounded-lg bg-[var(--color-surface-strong)] border border-[var(--color-border)] px-3 text-xs font-medium text-[var(--color-text-primary)] focus:outline-none focus:border-indigo-500 transition-colors shadow-inner"
                    placeholder="sentra_"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="generator-password-length"
                      className="flex items-center gap-2 text-3xs font-bold text-[var(--color-text-muted)] uppercase tracking-wider"
                    >
                      <KeyRound size={12} /> Password length
                    </label>
                    <span className="text-3xs font-mono font-bold text-indigo-500 bg-indigo-500/10 px-1.5 py-0.5 rounded">
                      {config.passwordLength} chars
                    </span>
                  </div>
                  <input
                    id="generator-password-length"
                    type="range"
                    min="8"
                    max="32"
                    disabled={isSavingConfig}
                    value={config.passwordLength}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        passwordLength: Number(e.target.value),
                      })
                    }
                    className="w-full h-1.5 bg-[var(--color-surface-strong)] rounded-lg appearance-none cursor-pointer border border-[var(--color-border)] accent-indigo-500 my-2"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-3xs font-bold text-[var(--color-text-muted)] uppercase tracking-wider">
                    <Zap size={12} /> Accounts per batch
                  </label>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      disabled={isSavingConfig}
                      onClick={() =>
                        setConfig({
                          ...config,
                          multiGenerateCount: Math.max(
                            1,
                            config.multiGenerateCount - 1,
                          ),
                        })
                      }
                      className="w-9 h-9 p-0 rounded-lg text-xs"
                    >
                      -
                    </Button>
                    <input
                      type="number"
                      min="1"
                      max="25"
                      disabled={isSavingConfig}
                      value={config.multiGenerateCount}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          multiGenerateCount: Math.max(
                            1,
                            Math.min(25, parseInt(e.target.value) || 1),
                          ),
                        })
                      }
                      className="flex-1 h-9 rounded-lg bg-[var(--color-surface-strong)] border border-[var(--color-border)] text-center text-xs font-bold text-[var(--color-text-primary)] focus:outline-none focus:border-indigo-500 shadow-inner"
                    />
                    <Button
                      variant="outline"
                      disabled={isSavingConfig}
                      onClick={() =>
                        setConfig({
                          ...config,
                          multiGenerateCount: Math.min(
                            25,
                            config.multiGenerateCount + 1,
                          ),
                        })
                      }
                      className="w-9 h-9 p-0 rounded-lg text-xs"
                    >
                      +
                    </Button>
                  </div>
                </div>

                <label className="block space-y-1.5 text-xs text-[var(--color-text-secondary)]">
                  <span>Account owner's birth date (optional)</span>
                  <input
                    type="date"
                    value={config.birthDate ?? ""}
                    max={new Date().toISOString().slice(0, 10)}
                    disabled={isSavingConfig}
                    onChange={(event) =>
                      setConfig({ ...config, birthDate: event.target.value })
                    }
                    className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-strong)] px-3 py-2"
                  />
                  <span className="block text-[var(--color-text-muted)]">
                    Save a birth date to fill it in during sign-up.
                  </span>
                </label>
                <p className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                  <MonitorSmartphone size={14} aria-hidden="true" />
                  Sign-up uses the same system browser as Add Account.
                </p>

                <div className="grid grid-cols-1 gap-2 pt-3 border-t border-[var(--color-border)]">
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-strong)]/40 px-3 py-2.5 transition-colors hover:border-indigo-500/30">
                    <span className="text-xs font-semibold text-[var(--color-text-primary)] flex items-center gap-2">
                      <Shield size={14} className="text-purple-400" />
                      Include special characters
                    </span>
                    <CustomCheckbox
                      disabled={isSavingConfig}
                      checked={config.includeSpecialChars}
                      onChange={() =>
                        setConfig({
                          ...config,
                          includeSpecialChars: !config.includeSpecialChars,
                        })
                      }
                    />
                  </label>
                </div>
              </div>

              <div className="border-t border-[var(--color-border)] bg-[var(--color-surface-strong)]/20 px-4 py-3 flex items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  disabled={isSavingConfig}
                  onClick={onClose}
                  className="h-8 text-xs px-4"
                >
                  Cancel
                </Button>
                <Button
                  variant="default"
                  onClick={handleUpdateConfig}
                  className="h-8 text-xs px-4 bg-indigo-600 hover:bg-indigo-500 text-[var(--color-text-primary)]"
                  disabled={isSavingConfig}
                >
                  {isSavingConfig ? "Saving..." : "Apply"}
                </Button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
