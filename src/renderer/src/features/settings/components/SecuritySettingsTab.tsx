import { platform } from "@renderer/api/platform";
import { api } from "@renderer/api";
import React, { useState, useRef, useEffect, useCallback } from "react";
import { motion } from "framer-motion";
import {
  Lock,
  Globe,
  RotateCcw,
  Zap,
  Sliders,
  AlertTriangle,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { BentoCard, BentoToggle, SectionHeading } from "./SharedComponents";
import CustomDropdown from "../../../components/UI/menus/CustomDropdown";
import { Button } from "../../../components/UI/buttons/Button";
import BackupIcon from "../../../components/UI/icons/BackupIcon";
import { Account, Settings } from "../../../types";
import { useNotificationTrayStore } from "../../system/stores/useNotificationTrayStore";
import { queryKeys } from "../../../../../shared/queryKeys";
import PinSetupDialog from "../../../components/UI/security/PinSetupDialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
  DialogBody,
} from "../../../components/UI/dialogs/Dialog";
import RobloxAdvancedSettings from "./RobloxAdvancedSettings";
import UserAgentSettingsModal from "./UserAgentSettingsModal";
import { useUpdateSettings } from "../api/useSettings";
interface SecuritySettingsTabProps {
  accounts: Account[];
  settings: Settings;
  onUpdateSettings: (newSettings: Partial<Settings>) => void;
}
export const SecuritySettingsTab: React.FC<SecuritySettingsTabProps> = ({
  accounts,
  settings,
  onUpdateSettings,
}) => {
  const isMac = platform.isMac;
  const queryClient = useQueryClient();
  const { mutateAsync: saveSettings } = useUpdateSettings();
  const addNotification = useNotificationTrayStore((s) => s.addNotification);
  const [isPinDialogOpen, setIsPinDialogOpen] = useState(false);
  const [isBackupDialogOpen, setIsBackupDialogOpen] = useState(false);
  const [isRestoreDialogOpen, setIsRestoreDialogOpen] = useState(false);
  const [backupStep, setBackupStep] = useState<"pin" | "backuppin">("pin");
  const [restoreStep, setRestoreStep] = useState<"pin" | "backuppin" | "file">(
    "pin",
  );
  const [backupPin, setBackupPin] = useState<string[]>(Array(6).fill(""));
  const [backupPinConfirm, setBackupPinConfirm] = useState<string[]>(
    Array(6).fill(""),
  );
  const [restorePin, setRestorePin] = useState<string[]>(Array(6).fill(""));
  const [restoreBackupPin, setRestoreBackupPin] = useState<string[]>(
    Array(6).fill(""),
  );
  const [selectedBackupFile, setSelectedBackupFile] = useState<string | null>(
    null,
  );
  const [isBackupLoading, setIsBackupLoading] = useState(false);
  const [isRestoreLoading, setIsRestoreLoading] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [isRobloxSettingsOpen, setIsRobloxSettingsOpen] = useState(false);
  const [robloxSettingsBusy, setRobloxSettingsBusy] = useState(false);
  const robloxSettingsWorking = useRef(false);
  const onRobloxSettingsWorking = (working: boolean) => {
    robloxSettingsWorking.current = working;
    setRobloxSettingsBusy(working);
  };
  const dismissRobloxSettings = () => {
    if (!robloxSettingsWorking.current) setIsRobloxSettingsOpen(false);
  };
  const [isUserAgentModalOpen, setIsUserAgentModalOpen] = useState(false);
  const handleRobloxSettingsChange = useCallback(
    async (updates: Partial<Settings>) => {
      await saveSettings(updates);
    },
    [saveSettings],
  );
  const [userAgent, setUserAgent] =
    useState<Awaited<ReturnType<typeof api.getUserAgentState>>>();
  const [agentReadFailed, setAgentReadFailed] = useState(false);
  const [agentReadAttempt, setAgentReadAttempt] = useState(0);
  const [isLoadingUserAgent, setIsLoadingUserAgent] = useState(false);
  const backupPinRefs = useRef<(HTMLInputElement | null)[]>([]);
  const backupPinConfirmRefs = useRef<(HTMLInputElement | null)[]>([]);
  const restorePinRefs = useRef<(HTMLInputElement | null)[]>([]);
  const restoreBackupPinRefs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    if (!isBackupDialogOpen) {
      backupPinRefs.current = [];
      backupPinConfirmRefs.current = [];
    }
  }, [isBackupDialogOpen]);
  useEffect(() => {
    if (!isRestoreDialogOpen) {
      restorePinRefs.current = [];
      restoreBackupPinRefs.current = [];
    }
  }, [isRestoreDialogOpen]);
  useEffect(() => {
    let active = true;
    void api.getUserAgentState().then(
      (state) => {
        if (active) setUserAgent(state);
      },
      () => {
        if (active) setAgentReadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [agentReadAttempt]);
  const updateActiveAgent = ({
    userAgent: agent,
    index,
  }: {
    userAgent: string;
    index: number;
  }) =>
    setUserAgent(
      (current) =>
        current && { ...current, currentUserAgent: agent, currentIndex: index },
    );
  const handleRotateNext = async () => {
    try {
      setIsLoadingUserAgent(true);
      const result = await api.swapUserAgent();
      updateActiveAgent(result);
      addNotification({
        type: "success",
        title: "User Agent Swapped",
        message: `Rotated to user agent #${result.index + 1}`,
      });
    } catch (error) {
      console.error("[SettingsTab] Failed to swap user agent:", error);
      addNotification({
        type: "error",
        title: "Swap Failed",
        message:
          error instanceof Error ? error.message : "Failed to swap user agent",
      });
    } finally {
      setIsLoadingUserAgent(false);
    }
  };
  const handleSelectAgent = async (index: number) => {
    try {
      setIsLoadingUserAgent(true);
      const result = await api.setUserAgentIndex(index);
      updateActiveAgent(result);
      addNotification({
        type: "success",
        title: "User Agent Selected",
        message: `Switched to user agent #${result.index + 1}`,
      });
    } catch (error) {
      console.error("[SettingsTab] Failed to set user agent:", error);
      addNotification({
        type: "error",
        title: "Selection Failed",
        message:
          error instanceof Error
            ? error.message
            : "Failed to select user agent",
      });
    } finally {
      setIsLoadingUserAgent(false);
    }
  };
  const handleSaveRotation = async (enabled: boolean, minutes: number) => {
    try {
      setIsLoadingUserAgent(true);
      setUserAgent(await api.setAutoSwapUserAgent(enabled, minutes));
    } finally {
      setIsLoadingUserAgent(false);
    }
  };
  const focusFirstRef = (
    refs: React.MutableRefObject<(HTMLInputElement | null)[]>,
  ) => {
    const tryFocus = () => {
      for (let i = 0; i < refs.current.length; i++) {
        const el = refs.current[i];
        if (el) {
          try {
            el.focus();
            el.select();
            return true;
          } catch (e) {
            console.warn(
              "Failed to load FFlags:",
              e instanceof Error ? e.message : String(e),
            );
          }
        }
      }
      return false;
    };
    if (typeof window !== "undefined") {
      requestAnimationFrame(() => {
        if (!tryFocus()) setTimeout(tryFocus, 50);
      });
    } else {
      tryFocus();
    }
  };
  useEffect(() => {
    if (isBackupDialogOpen && backupStep === "pin") {
      backupPinRefs.current = new Array(6).fill(null);
      backupPinConfirmRefs.current = new Array(6).fill(null);
      focusFirstRef(backupPinRefs);
    }
  }, [isBackupDialogOpen, backupStep]);
  useEffect(() => {
    if (isBackupDialogOpen && backupStep === "backuppin") {
      backupPinRefs.current = new Array(6).fill(null);
      backupPinConfirmRefs.current = new Array(6).fill(null);
      focusFirstRef(backupPinRefs);
    }
  }, [isBackupDialogOpen, backupStep]);
  useEffect(() => {
    if (isRestoreDialogOpen && restoreStep === "pin") {
      restorePinRefs.current = new Array(6).fill(null);
      restoreBackupPinRefs.current = new Array(6).fill(null);
      focusFirstRef(restorePinRefs);
    }
  }, [isRestoreDialogOpen, restoreStep]);
  useEffect(() => {
    if (isRestoreDialogOpen && restoreStep === "backuppin") {
      restorePinRefs.current = new Array(6).fill(null);
      restoreBackupPinRefs.current = new Array(6).fill(null);
      focusFirstRef(restoreBackupPinRefs);
    }
  }, [isRestoreDialogOpen, restoreStep]);
  const handleBackupAccounts = async () => {
    setBackupError(null);
    if (backupStep === "pin") {
      const pinStr = backupPin.join("");
      if (backupPin.some((digit) => digit === "")) {
        setBackupError("Please enter all 6 digits");
        return;
      }
      try {
        const result = await api.verifyPin(pinStr);
        if (result.success) {
          setBackupStep("backuppin");
          setBackupPin(Array(6).fill(""));
          setBackupPinConfirm(Array(6).fill(""));
        } else {
          setBackupError("Incorrect PIN");
          setBackupPin(Array(6).fill(""));
        }
      } catch (error) {
        setBackupError(
          "PIN verification failed: " +
            (error instanceof Error ? error.message : String(error)),
        );
        setBackupPin(Array(6).fill(""));
      }
    } else if (backupStep === "backuppin") {
      const pin1 = backupPin.join("");
      const pin2 = backupPinConfirm.join("");
      if (backupPin.some((digit) => digit === "")) {
        setBackupError("Please enter all 6 digits for encryption PIN");
        return;
      }
      if (backupPinConfirm.some((digit) => digit === "")) {
        setBackupError("Please enter all 6 digits for confirmation PIN");
        return;
      }
      if (pin1 !== pin2) {
        setBackupError("Backup PINs do not match");
        setBackupPin(Array(6).fill(""));
        setBackupPinConfirm(Array(6).fill(""));
        return;
      }
      setIsBackupLoading(true);
      try {
        const accountsData = accounts;
        let saveLocation: string | undefined;
        try {
          saveLocation = await api.chooseBackupLocation();
        } catch {
          throw new Error("Backup cancelled");
        }
        const filepath = await api.createBackup(
          accountsData,
          pin1,
          saveLocation,
        );
        addNotification({
          type: "success",
          title: "Backup created",
          message: `Saved backup to ${filepath}`,
        });
        setIsBackupDialogOpen(false);
        setBackupStep("pin");
        setBackupPin(Array(6).fill(""));
        setBackupPinConfirm(Array(6).fill(""));
        setBackupError(null);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        addNotification({
          type: "error",
          title: "Backup failed",
          message: msg,
        });
        setBackupError("Backup failed: " + msg);
      } finally {
        setIsBackupLoading(false);
      }
    }
  };
  const handleRestoreBackup = async () => {
    setRestoreError(null);
    if (restoreStep === "pin") {
      const pinStr = restorePin.join("");
      if (restorePin.some((digit) => digit === "")) {
        setRestoreError("Please enter all 6 digits");
        return;
      }
      try {
        const result = await api.verifyPin(pinStr);
        if (result.success) {
          setRestoreStep("file");
          setRestorePin(Array(6).fill(""));
        } else {
          setRestoreError("Incorrect PIN");
          setRestorePin(Array(6).fill(""));
        }
      } catch (error) {
        setRestoreError(
          "PIN verification failed: " +
            (error instanceof Error ? error.message : String(error)),
        );
        setRestorePin(Array(6).fill(""));
      }
    } else if (restoreStep === "file") {
      try {
        const filepath = await api.pickBackupFile();
        if (filepath) {
          setSelectedBackupFile(filepath);
          setRestoreStep("backuppin");
        }
      } catch (error) {
        setRestoreError(
          "File selection failed: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    } else if (restoreStep === "backuppin") {
      const pinStr = restoreBackupPin.join("");
      if (restoreBackupPin.some((digit) => digit === "")) {
        setRestoreError("Please enter all 6 digits");
        return;
      }
      if (!selectedBackupFile) {
        setRestoreError("No backup file selected");
        return;
      }
      setIsRestoreLoading(true);
      try {
        const restoredAccounts = await api.restoreBackup(
          selectedBackupFile,
          pinStr,
        );
        const current = await api.getAccounts();
        const imported = (restoredAccounts as Account[]).filter(
          (candidate) =>
            !current.some(
              (account) =>
                account.id === candidate.id ||
                (account.userId && account.userId === candidate.userId),
            ),
        );
        await api.saveAccounts([...current, ...imported], current);
        addNotification({
          type: "success",
          title: "Backup restored",
          message: `Imported ${restoredAccounts.length} accounts from backup`,
        });
        setIsRestoreDialogOpen(false);
        setRestoreStep("pin");
        setRestorePin(Array(6).fill(""));
        setRestoreBackupPin(Array(6).fill(""));
        setSelectedBackupFile(null);
        setRestoreError(null);
        queryClient.invalidateQueries({ queryKey: ["accounts"] });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        addNotification({
          type: "error",
          title: "Restore failed",
          message: msg,
        });
        setRestoreError("Restore failed: " + msg);
      } finally {
        setIsRestoreLoading(false);
      }
    }
  };
  const handlePinInputChange = useCallback(
    (
      index: number,
      value: string,
      setter: any,
      refs: React.MutableRefObject<(HTMLInputElement | null)[]>,
    ) => {
      const digit = value.slice(-1);
      if (!/^\d?$/.test(digit)) return;
      setter((prev: string[]) => {
        const newPin = [...prev];
        newPin[index] = digit;
        return newPin;
      });
      if (digit && index < 5) {
        refs.current[index + 1]?.focus();
      }
    },
    [],
  );
  const handlePinKeyDown = useCallback(
    (
      index: number,
      e: React.KeyboardEvent<HTMLInputElement>,
      currentPin: string[],
      setter: any,
      refs: React.MutableRefObject<(HTMLInputElement | null)[]>,
    ) => {
      if (e.key === "Backspace") {
        e.preventDefault();
        if (!currentPin[index] && index > 0) {
          refs.current[index - 1]?.focus();
          setter((prev: string[]) => {
            const newPin = [...prev];
            newPin[index - 1] = "";
            return newPin;
          });
        } else {
          setter((prev: string[]) => {
            const newPin = [...prev];
            newPin[index] = "";
            return newPin;
          });
        }
      }
    },
    [],
  );
  const renderPinInputs = (
    values: string[],
    setter: any,
    refs: React.MutableRefObject<(HTMLInputElement | null)[]>,
  ) => (
    <div className="flex gap-2 justify-center">
      {values.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          aria-label={`PIN digit ${index + 1}`}
          type="password"
          inputMode="numeric"
          maxLength={1}
          value={digit}
          onChange={(e) =>
            handlePinInputChange(index, e.target.value, setter, refs)
          }
          onKeyDown={(e) => handlePinKeyDown(index, e, values, setter, refs)}
          onPaste={(e) => {
            try {
              const text = e.clipboardData?.getData("text") || "";
              const digits = text.replace(/\D/g, "").split("");
              if (digits.length === 0) return;
              setter((prev: string[]) => {
                const next = [...prev];
                for (
                  let i = 0;
                  i < digits.length && index + i < next.length;
                  i++
                ) {
                  next[index + i] = digits[i];
                }
                return next;
              });
              requestAnimationFrame(() => {
                const lastIndex = Math.min(
                  index + digits.length - 1,
                  refs.current.length - 1,
                );
                refs.current[lastIndex]?.focus();
              });
            } catch {}
          }}
          onPointerDown={() => {
            try {
              refs.current[index]?.focus();
            } catch {}
          }}
          onTouchStart={() => {
            try {
              refs.current[index]?.focus();
            } catch {}
          }}
          onClick={() => {
            try {
              refs.current[index]?.focus();
            } catch {}
          }}
          tabIndex={0}
          style={{ pointerEvents: "auto" }}
          className="w-10 h-12 text-center text-xl font-mono rounded-lg border-2 bg-[var(--color-surface)] text-[var(--color-text-primary)] focus:outline-none transition-all border-[var(--color-border-strong)] focus:border-[var(--accent-color)] focus:ring-2 focus:ring-[var(--accent-color)]/25"
        />
      ))}
    </div>
  );
  const handlePinSave = async (newPin: string | null, currentPin?: string) => {
    const result = await api.setPin(newPin, currentPin);
    if (result.success) {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.settings.snapshot(),
      });
    }
    return result;
  };
  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
      >
        <div className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2">
          <SectionHeading label="Access Control" />

          <BentoCard
            colSpan={2}
            icon={<Lock size={16} />}
            title="PIN Lock"
            description={
              settings.pinCode
                ? "Sentra requires your PIN at startup."
                : "Require a six-digit PIN when Sentra starts."
            }
            action={
              <Button
                type="button"
                size="sm"
                variant={settings.pinCode ? "outline" : "default"}
                onClick={() => setIsPinDialogOpen(true)}
              >
                {settings.pinCode ? "Manage PIN" : "Set Up PIN"}
              </Button>
            }
          />

          <SectionHeading label="Backup & Restore" />

          <BentoCard
            icon={<BackupIcon size={16} />}
            title="Backup Accounts"
            description="Create an encrypted backup of all your accounts."
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setIsBackupDialogOpen(true);
                setBackupStep("pin");
                setBackupPin(Array(6).fill(""));
                setBackupPinConfirm(Array(6).fill(""));
              }}
              className="w-full gap-2"
            >
              <BackupIcon size={14} />
              Create Backup
            </Button>
          </BentoCard>

          <BentoCard
            icon={<RotateCcw size={16} />}
            title="Restore Accounts"
            description="Restore accounts from an existing backup file."
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setIsRestoreDialogOpen(true);
                setRestoreStep("pin");
                setRestorePin(Array(6).fill(""));
                setRestoreBackupPin(Array(6).fill(""));
                setSelectedBackupFile(null);
              }}
              className="w-full gap-2"
            >
              <RotateCcw size={14} />
              Load Backup
            </Button>
          </BentoCard>

          <SectionHeading label="Advanced Features" />

          <BentoCard
            icon={<Globe size={16} />}
            title="API User Agent"
            description={
              userAgent
                ? userAgent.autoSwapEnabled
                  ? `Auto-rotating every ${userAgent.autoSwapIntervalMinutes}m`
                  : `Static — Agent #${userAgent.currentIndex + 1}`
                : agentReadFailed
                  ? "Could not load API User Agent settings."
                  : "Loading API User Agent settings…"
            }
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!userAgent && !agentReadFailed}
              onClick={() => {
                if (userAgent) setIsUserAgentModalOpen(true);
                else {
                  setAgentReadFailed(false);
                  setAgentReadAttempt((attempt) => attempt + 1);
                }
              }}
              className="w-full gap-2"
            >
              <Globe size={14} />
              {agentReadFailed ? "Retry loading API User Agent" : "Configure"}
            </Button>
          </BentoCard>

          <BentoCard
            icon={<Zap size={16} />}
            title="Multi-Instance"
            description={
              isMac
                ? "Launch separate Roblox clients. Experimental on macOS."
                : "Mutex prevents the singleton lock. Handle takeover releases only Roblox's singleton event in existing Player processes; no external utility is needed."
            }
            accent="warning"
          >
            <div className="flex items-center justify-between gap-3">
              {settings.allowMultipleInstances && (
                <div className="flex-1 flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <CustomDropdown
                      options={[
                        { value: "mutex", label: "Mutex" },
                        { value: "handle64", label: "Handle takeover" },
                      ]}
                      disabled={isMac}
                      value={isMac ? "mutex" : settings.multiInstanceMethod}
                      onChange={(method) => {
                        if (
                          method === "handle64" &&
                          !confirm(
                            "Allow Sentra to release the singleton event in running Roblox Player processes? Other handles and processes will not be touched.",
                          )
                        )
                          return;
                        onUpdateSettings({
                          multiInstanceMethod: method as "mutex" | "handle64",
                        });
                      }}
                      placeholder="Method"
                    />
                  </div>
                </div>
              )}

              <BentoToggle
                ariaLabel="Multi-Instance"
                checked={settings.allowMultipleInstances}
                onChange={() =>
                  onUpdateSettings({
                    allowMultipleInstances: !settings.allowMultipleInstances,
                  })
                }
              />
            </div>
          </BentoCard>

          <BentoCard
            colSpan={2}
            icon={<Sliders size={16} />}
            title="Roblox Advanced Settings"
            description={
              isMac
                ? "App-wide anti-AFK, timeout relaunch, and window layouts for tracked Roblox clients. Performance controls are Windows-only."
                : "App-wide controls for tracked Roblox clients: anti-AFK, relaunch, window layouts, and supported performance options."
            }
            action={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setIsRobloxSettingsOpen(true)}
                aria-label="Configure Roblox advanced settings"
              >
                Configure
              </Button>
            }
          />
        </div>
      </motion.div>

      <PinSetupDialog
        isOpen={isPinDialogOpen}
        onClose={() => setIsPinDialogOpen(false)}
        onSave={handlePinSave}
        currentPin={settings.pinCode}
      />

      <Dialog
        isOpen={isBackupDialogOpen}
        onClose={() => setIsBackupDialogOpen(false)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-[var(--accent-color-text)]" />
              <DialogTitle>
                {backupStep === "pin" ? "Verify PIN" : "Set Backup PIN"}
              </DialogTitle>
            </div>
            <DialogClose />
          </DialogHeader>
          <DialogBody className="space-y-6">
            {backupError && (
              <div className="flex items-center gap-3 p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0" />
                <span className="text-sm text-red-400">{backupError}</span>
              </div>
            )}
            {backupStep === "pin" ? (
              <>
                <div className="space-y-2">
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    Enter your PIN to proceed with account backup.
                  </p>
                  {renderPinInputs(backupPin, setBackupPin, backupPinRefs)}
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <label className="text-sm text-[var(--color-text-secondary)]">
                    Create a PIN to encrypt your backup file. You'll need this
                    PIN to restore.
                  </label>
                  {renderPinInputs(backupPin, setBackupPin, backupPinRefs)}
                </div>
                <div className="space-y-2">
                  <label className="text-sm text-[var(--color-text-secondary)]">
                    Confirm PIN
                  </label>
                  {renderPinInputs(
                    backupPinConfirm,
                    setBackupPinConfirm,
                    backupPinConfirmRefs,
                  )}
                </div>
              </>
            )}
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setIsBackupDialogOpen(false)}
                className="flex-1 px-4 py-2 text-sm rounded-lg border border-[var(--color-border-strong)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleBackupAccounts}
                disabled={isBackupLoading}
                className="flex-1 px-4 py-2 text-sm rounded-lg bg-[var(--accent-color)] text-[var(--accent-color-foreground)] hover:opacity-90 disabled:opacity-50 transition-colors font-medium"
              >
                {isBackupLoading
                  ? "Creating..."
                  : backupStep === "pin"
                    ? "Next"
                    : "Create Backup"}
              </button>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Dialog
        isOpen={isRestoreDialogOpen}
        onClose={() => setIsRestoreDialogOpen(false)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-[var(--accent-color-text)]" />
              <DialogTitle>
                {restoreStep === "pin"
                  ? "Verify PIN"
                  : restoreStep === "file"
                    ? "Select Backup"
                    : "Enter Backup PIN"}
              </DialogTitle>
            </div>
            <DialogClose />
          </DialogHeader>
          <DialogBody className="space-y-6">
            {restoreError && (
              <div className="flex items-center gap-3 p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-red-500 flex-shrink-0" />
                <span className="text-sm text-red-400">{restoreError}</span>
              </div>
            )}
            {restoreStep === "pin" ? (
              <>
                <div className="space-y-2">
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    Enter your PIN to proceed with account restoration.
                  </p>
                  {renderPinInputs(restorePin, setRestorePin, restorePinRefs)}
                </div>
              </>
            ) : restoreStep === "file" ? (
              <>
                <p className="text-sm text-[var(--color-text-secondary)]">
                  Click the button below to select your backup file.
                </p>
                {selectedBackupFile && (
                  <p className="text-xs text-[var(--color-text-secondary)] bg-[var(--color-surface-hover)] p-2 rounded-lg break-all">
                    Selected: {selectedBackupFile.split("\\").pop()}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <label className="text-sm text-[var(--color-text-secondary)]">
                    Enter the PIN that was used to create the backup file.
                  </label>
                  {renderPinInputs(
                    restoreBackupPin,
                    setRestoreBackupPin,
                    restoreBackupPinRefs,
                  )}
                </div>
              </>
            )}
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setIsRestoreDialogOpen(false)}
                className="flex-1 px-4 py-2 text-sm rounded-lg border border-[var(--color-border-strong)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleRestoreBackup}
                disabled={isRestoreLoading}
                className="flex-1 px-4 py-2 text-sm rounded-lg bg-[var(--accent-color)] text-[var(--accent-color-foreground)] hover:opacity-90 disabled:opacity-50 transition-colors font-medium"
              >
                {isRestoreLoading
                  ? "Processing..."
                  : restoreStep === "pin"
                    ? "Next"
                    : restoreStep === "file"
                      ? "Select File"
                      : "Restore"}
              </button>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Dialog isOpen={isRobloxSettingsOpen} onClose={dismissRobloxSettings}>
        <DialogContent
          aria-label="Roblox Advanced Settings"
          className="flex h-[min(80vh,690px)] w-[calc(100vw-2rem)] max-w-2xl flex-col"
        >
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Sliders className="w-5 h-5 text-[var(--accent-color-text)]" />
              <DialogTitle>Roblox Advanced Settings</DialogTitle>
            </div>
            <DialogClose
              aria-label="Close Roblox advanced settings"
              disabled={robloxSettingsBusy}
            />
          </DialogHeader>
          <DialogBody className="px-4 py-3 flex-1 min-h-0">
            {isRobloxSettingsOpen && (
              <RobloxAdvancedSettings
                settings={settings}
                onSettingsChange={handleRobloxSettingsChange}
                onClose={() => setIsRobloxSettingsOpen(false)}
                onWorkingChange={onRobloxSettingsWorking}
              />
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>

      {isUserAgentModalOpen && userAgent && (
        <UserAgentSettingsModal
          onClose={() => setIsUserAgentModalOpen(false)}
          currentUserAgent={userAgent.currentUserAgent}
          userAgentIndex={userAgent.currentIndex}
          allUserAgents={userAgent.agents}
          isLoadingUserAgent={isLoadingUserAgent}
          isAutoSwapEnabled={userAgent.autoSwapEnabled}
          autoSwapInterval={userAgent.autoSwapIntervalMinutes}
          onRotateNext={handleRotateNext}
          onSelectAgent={handleSelectAgent}
          onSaveRotation={handleSaveRotation}
        />
      )}
    </>
  );
};
