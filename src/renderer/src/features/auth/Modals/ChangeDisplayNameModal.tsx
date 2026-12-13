import { api } from "@renderer/api";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/UI/dialogs/Dialog";
import {
  bulkOperationLimiter,
  executeWithRetry,
  sleep,
} from "@renderer/lib/rateLimiter";
import { useUIStore } from "@renderer/stores/useUIStore";
import { useNotification } from "@renderer/system/stores/useSnackbarStore";
import { Account } from "@renderer/types";
import { CheckCircle2, Edit3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
interface ChangeDisplayNameModalProps {
  accounts: Account[];
  selectedIds: Set<string>;
  onAccountsChange: (update: (accounts: Account[]) => Account[]) => void;
}
export const ChangeDisplayNameModal = ({
  accounts,
  selectedIds,
  onAccountsChange,
}: ChangeDisplayNameModalProps) => {
  const isOpen = useUIStore((s) => s.modals.changeDisplayName);
  const closeModal = useUIStore((s) => s.closeModal);
  const { showNotification } = useNotification();
  const [newName, setNewName] = useState("");
  const [useSequential, setUseSequential] = useState(false);
  const [startingNumber, setStartingNumber] = useState(1);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processedCount, setProcessedCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [currentAccountLabel, setCurrentAccountLabel] = useState("");
  const [resultMessages, setResultMessages] = useState<string[]>([]);
  const activeOperation = useRef<AbortController | null>(null);
  const selectedAccounts = accounts.filter((account) =>
    selectedIds.has(account.id),
  );
  const selectedCount = selectedAccounts.length;
  useEffect(
    () => () => {
      activeOperation.current?.abort();
      activeOperation.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!isOpen) {
      activeOperation.current?.abort();
      activeOperation.current = null;
      setIsProcessing(false);
      return;
    }
    if (activeOperation.current) return;
    setNewName("");
    setUseSequential(selectedCount > 1);
    setStartingNumber(1);
    setProcessedCount(0);
    setTotalCount(0);
    setCurrentAccountLabel("");
    setResultMessages([]);
  }, [isOpen, selectedCount]);
  const handleClose = () => {
    if (!activeOperation.current) closeModal("changeDisplayName");
  };
  const handleSave = async () => {
    if (activeOperation.current || selectedCount === 0) return;
    const name = newName.trim();
    if (!name) {
      showNotification("Please enter a display name", "error");
      return;
    }
    const operation = new AbortController();
    activeOperation.current = operation;
    setIsProcessing(true);
    setProcessedCount(0);
    setTotalCount(selectedCount);
    setCurrentAccountLabel("");
    setResultMessages([]);
    showNotification("Starting display name update...", "info");
    const updatedNames = new Map<
      string,
      { userId: string; displayName: string }
    >();
    const failures: string[] = [];
    try {
      for (const [index, account] of selectedAccounts.entries()) {
        if (operation.signal.aborted) return;
        const nameToApply =
          useSequential && selectedCount > 1
            ? `${name}_${startingNumber + index}`
            : name;
        const accountLabel =
          account.username || account.displayName || account.id;
        setCurrentAccountLabel(accountLabel);
        const cookie = account.cookie?.trim();
        if (cookie) {
          try {
            const result = await executeWithRetry(bulkOperationLimiter, () => {
              if (operation.signal.aborted)
                throw new DOMException(
                  "Display name update cancelled",
                  "AbortError",
                );
              return api.user.setRobloxDisplayName(cookie, nameToApply);
            });
            if (result.success)
              updatedNames.set(account.id, {
                userId: account.userId,
                displayName: nameToApply,
              });
            else
              failures.push(
                `${accountLabel}: ${result.error || "Roblox rejected the name"}`,
              );
          } catch (error) {
            failures.push(
              `${accountLabel}: ${error instanceof Error ? error.message : "Unknown error"}`,
            );
          }
          if (index + 1 < selectedCount && !operation.signal.aborted)
            await sleep(1500);
        } else {
          failures.push(`${accountLabel}: No saved Roblox sign-in`);
        }
        if (operation.signal.aborted) return;
        setProcessedCount(index + 1);
        setResultMessages(failures.slice(-5));
      }
      if (updatedNames.size > 0) {
        onAccountsChange((current) =>
          current.map((account) => {
            const update = updatedNames.get(account.id);
            return update &&
              account.userId === update.userId &&
              account.displayName !== update.displayName
              ? { ...account, displayName: update.displayName }
              : account;
          }),
        );
      }
      if (failures.length > 0) {
        showNotification(
          `Updated ${updatedNames.size} accounts, ${failures.length} failed.`,
          "warning",
        );
      } else {
        showNotification(
          `Successfully updated ${updatedNames.size} account${updatedNames.size === 1 ? "" : "s"}.`,
          "success",
        );
        closeModal("changeDisplayName");
      }
    } catch (error) {
      showNotification(
        `Failed to save accounts: ${error instanceof Error ? error.message : "Unknown error"}`,
        "error",
      );
    } finally {
      if (activeOperation.current === operation) {
        activeOperation.current = null;
        setIsProcessing(false);
        setCurrentAccountLabel("");
      }
    }
  };
  return (
    <Dialog isOpen={isOpen} onClose={handleClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-500/10 rounded-xl border border-blue-500/20">
              <Edit3 size={20} className="text-blue-400" />
            </div>
            <div>
              <DialogTitle>Change Display Name</DialogTitle>
              <p className="text-sm text-[var(--color-text-muted)] mt-1">
                Change the Roblox display name for {selectedCount} account(s)
              </p>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="change-display-name-input"
              className="text-xs font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider"
            >
              New Display Name
            </label>
            <input
              id="change-display-name-input"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. MyBot"
              disabled={isProcessing}
              className="w-full h-10 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-3 text-sm focus:border-[var(--accent-color)] focus:ring-1 focus:ring-[var(--accent-color)] transition-all placeholder-[var(--color-text-muted)] text-[var(--color-text-primary)] disabled:opacity-60"
              autoFocus
            />
          </div>

          {(isProcessing || resultMessages.length > 0) && (
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4 text-sm text-[var(--color-text-primary)] space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span>
                  {isProcessing ? "Processing" : "Processed"} {processedCount}/
                  {totalCount}
                </span>
                <span className="font-medium text-[var(--accent-color-text)]">
                  {currentAccountLabel}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-border)]">
                <div
                  className="h-full rounded-full bg-[var(--accent-color)] transition-all"
                  style={{
                    width: `${(processedCount / Math.max(1, totalCount)) * 100}%`,
                  }}
                />
              </div>
              {resultMessages.length > 0 && (
                <div className="max-h-28 overflow-y-auto rounded-lg bg-[var(--color-surface)] p-2 text-xs text-[var(--color-text-secondary)]">
                  {resultMessages.slice(-5).map((message, index) => (
                    <div key={`${message}-${index}`} className="truncate">
                      {message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedCount > 1 && (
            <div className="space-y-3 pt-2">
              <label className="flex items-center gap-2 cursor-pointer group">
                <div className="relative flex items-center justify-center">
                  <input
                    type="checkbox"
                    checked={useSequential}
                    disabled={isProcessing}
                    onChange={(e) => setUseSequential(e.target.checked)}
                    className="peer sr-only"
                  />
                  <div className="w-5 h-5 rounded border-2 border-[var(--color-border)] peer-checked:border-[var(--accent-color)] peer-checked:bg-[var(--accent-color)] transition-all"></div>
                  <CheckCircle2
                    size={14}
                    className="absolute text-[var(--color-text-primary)] opacity-0 peer-checked:opacity-100 transition-opacity pointer-events-none"
                    strokeWidth={3}
                  />
                </div>
                <span className="text-sm font-medium text-[var(--color-text-secondary)] group-hover:text-[var(--color-text-primary)] transition-colors">
                  Append sequential numbers (e.g. {newName || "Name"} 1,{" "}
                  {newName || "Name"} 2)
                </span>
              </label>

              {useSequential && (
                <div className="pl-7 space-y-1.5 animate-panel-in">
                  <label
                    htmlFor="change-display-name-start"
                    className="text-xs font-semibold text-[var(--color-text-muted)]"
                  >
                    Starting Number
                  </label>
                  <input
                    id="change-display-name-start"
                    type="number"
                    value={startingNumber}
                    onChange={(e) =>
                      setStartingNumber(parseInt(e.target.value) || 1)
                    }
                    min={1}
                    disabled={isProcessing}
                    className="w-full h-9 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-3 text-sm focus:border-[var(--accent-color)] focus:ring-1 focus:ring-[var(--accent-color)] transition-all text-[var(--color-text-primary)]"
                  />
                </div>
              )}
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" onClick={handleClose} disabled={isProcessing}>
            Cancel
          </Button>
          <Button
            variant="default"
            onClick={handleSave}
            disabled={isProcessing || selectedCount === 0}
          >
            {isProcessing ? "Updating…" : "Save Changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
