import { api } from "@renderer/api";
import { bulkOperationLimiter } from "@renderer/lib/rateLimiter";
import { Account, AccountStatus } from "@renderer/types";
import { VoiceSettings } from "@shared/ipc-schemas";
import React, { memo, useCallback, useMemo, useState } from "react";
import { EmptyState } from "../../components/UI/feedback/EmptyState";
import {
  useSelectedIds,
  useSetSelectedIds,
  useToggleSelection,
} from "../../stores/useSelectionStore";
import {
  useOpenModal,
  useSetActiveMenu,
  useSetInfoAccount,
} from "../../stores/useUIStore";
import { useNotification } from "../system/stores/useSnackbarStore";
import AccountGridView from "./AccountGridView";
import AccountListView from "./AccountListView";
import AccountsToolbar from "./AccountsToolbar";
import { useVoiceSettingsForAccounts } from "./api/useVoiceSettings";
import { AccountsEmptyState } from "./components/AccountsEmptyState";
import {
  mergeValidationChanges,
  validateAccount,
  type ValidationChange,
} from "./accountValidation";
import { BulkRobloxSettingsModal } from "./Modals/BulkRobloxSettingsModal";
import { ChangeDisplayNameModal } from "./Modals/ChangeDisplayNameModal";
type ViewMode = "list" | "grid";
interface AccountsTabProps {
  accounts: Account[];
  onAccountsChange: (
    update: Account[] | ((accounts: Account[]) => Account[]),
  ) => void;
  onUpdateSortOrder?: (sortedIds: string[]) => void;
  allowMultipleInstances: boolean;
  privacyMode?: boolean;
  onBatchLaunchRequest?: (callback: (path?: string) => void) => void;
}
type VoiceBanInfo = {
  message: string;
  endsAt?: number;
};
const formatDurationShort = (ms: number) => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const parts: string[] = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (!days && minutes) parts.push(`${minutes}m`);
  if (parts.length === 0) parts.push("less than 1m");
  return parts.slice(0, 2).join(" ");
};
const getVoiceBanInfo = (status?: VoiceSettings): VoiceBanInfo | null => {
  if (!status || !status.isBanned) return null;
  const seconds = status.bannedUntil?.Seconds;
  const nanos = status.bannedUntil?.Nanos ?? 0;
  const endsAt =
    typeof seconds === "number"
      ? seconds * 1000 + Math.floor(nanos / 1000000)
      : undefined;
  if (!endsAt) {
    return { message: "Voice chat banned" };
  }
  const remaining = endsAt - Date.now();
  const message =
    remaining > 0
      ? `Voice chat banned · ${formatDurationShort(remaining)} left`
      : "Voice chat ban active";
  return { message, endsAt };
};
const AccountsTab = memo(
  ({
    accounts,
    onAccountsChange,
    onUpdateSortOrder,
    allowMultipleInstances,
    privacyMode,
  }: AccountsTabProps) => {
    const selectedIds = useSelectedIds();
    const setSelectedIds = useSetSelectedIds();
    const toggleSelection = useToggleSelection();
    const setActiveMenu = useSetActiveMenu();
    const setInfoAccount = useSetInfoAccount();
    const openModal = useOpenModal();
    const { showNotification } = useNotification();
    const [isBulkSettingsOpen, setIsBulkSettingsOpen] = useState(false);
    const [isValidating, setIsValidating] = useState(false);
    const validationRun = React.useRef({ running: false, cancelled: false });
    const latestAccounts = React.useRef(accounts);
    const mounted = React.useRef(true);
    latestAccounts.current = accounts;
    React.useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        validationRun.current.cancelled = true;
      };
    }, []);
    const { statusByAccountId } = useVoiceSettingsForAccounts(accounts);
    const notifiedVoiceBansRef = React.useRef<Set<string>>(new Set());
    const voiceBanInfo = useMemo(() => {
      const map: Record<string, VoiceBanInfo> = {};
      Object.entries(statusByAccountId).forEach(([accountId, status]) => {
        const info = getVoiceBanInfo(status);
        if (info) {
          map[accountId] = info;
        }
      });
      return map;
    }, [statusByAccountId]);
    React.useEffect(() => {
      Object.entries(voiceBanInfo).forEach(([accountId, info]) => {
        if (notifiedVoiceBansRef.current.has(accountId)) return;
        const account = accounts.find((a) => a.id === accountId);
        const name = privacyMode
          ? "An account"
          : account?.displayName || account?.username || "Account";
        const remainingText = info.message
          .replace("Voice chat banned", "")
          .replace(/^·\s*/, "");
        const message =
          remainingText.length > 0
            ? `${name} is voice chat banned — ${remainingText}`
            : `${name} is voice chat banned`;
        showNotification(message, "warning");
        notifiedVoiceBansRef.current.add(accountId);
      });
    }, [voiceBanInfo, accounts, showNotification, privacyMode]);
    const [searchQuery, setSearchQuery] = useState("");
    const [viewMode, setViewMode] = useState<ViewMode>("list");
    const [statusFilter, setStatusFilter] = useState<AccountStatus | "All">(
      "All",
    );
    React.useEffect(() => {
      const loadViewMode = async () => {
        try {
          const savedMode = await api.getAccountsViewMode();
          if (savedMode) {
            setViewMode(savedMode);
          }
        } catch (error) {
          console.error("Failed to load view mode:", error);
        }
      };
      loadViewMode();
    }, []);
    const handleViewModeToggle = () => {
      const newMode = viewMode === "list" ? "grid" : "list";
      setViewMode(newMode);
      void api.setAccountsViewMode(newMode).catch(() => {
        showNotification(
          "Could not save the accounts view preference",
          "error",
        );
      });
    };
    const filteredAccounts = useMemo(() => {
      return accounts.filter((acc) => {
        const matchesSearch =
          (acc.displayName || "")
            .toLowerCase()
            .includes(searchQuery.toLowerCase()) ||
          (acc.username || "")
            .toLowerCase()
            .includes(searchQuery.toLowerCase()) ||
          (acc.notes || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
          (acc.userId || "").includes(searchQuery.trim());
        const matchesStatus =
          statusFilter === "All" || acc.status === statusFilter;
        return matchesSearch && matchesStatus;
      });
    }, [accounts, searchQuery, statusFilter]);
    const selectedAccounts = accounts.filter((account) =>
      selectedIds.has(account.id),
    );
    const visibleSelectedCount = filteredAccounts.filter((account) =>
      selectedIds.has(account.id),
    ).length;
    const allSelected =
      filteredAccounts.length > 0 &&
      visibleSelectedCount === filteredAccounts.length;
    const isIndeterminate = visibleSelectedCount > 0 && !allSelected;
    const toggleSelectAll = useCallback(() => {
      const next = new Set(selectedIds);
      filteredAccounts.forEach((account) => {
        if (allSelected) next.delete(account.id);
        else next.add(account.id);
      });
      setSelectedIds(next);
    }, [allSelected, filteredAccounts, selectedIds, setSelectedIds]);
    const toggleSelect = useCallback(
      (id: string) => {
        toggleSelection(id);
      },
      [toggleSelection],
    );
    const handleMenuOpen = useCallback(
      (e: React.MouseEvent, id: string) => {
        e.preventDefault();
        e.stopPropagation();
        setActiveMenu({
          id,
          x: e.clientX,
          y: e.clientY,
        });
      },
      [setActiveMenu],
    );
    const handleInfoOpen = useCallback(
      (e: React.MouseEvent, account: Account) => {
        e.stopPropagation();
        setInfoAccount(account);
      },
      [setInfoAccount],
    );
    const isFiltering = searchQuery !== "" || statusFilter !== "All";
    const handleMoveAccount = useCallback(
      (fromId: string, toId: string) => {
        if (isFiltering) return;
        const fromIndex = accounts.findIndex((a) => a.id === fromId);
        const toIndex = accounts.findIndex((a) => a.id === toId);
        if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
        const newAccounts = accounts.map((account) => ({ ...account }));
        const [movedItem] = newAccounts.splice(fromIndex, 1);
        newAccounts.splice(toIndex, 0, movedItem);
        if (onUpdateSortOrder) {
          onUpdateSortOrder(newAccounts.map((a) => a.id));
        }
      },
      [isFiltering, accounts, onUpdateSortOrder],
    );
    const totalRobux = useMemo(() => {
      if (selectedIds.size > 0) {
        return accounts
          .filter((a) => selectedIds.has(a.id))
          .reduce((sum, acc) => sum + (acc.robuxBalance || 0), 0);
      }
      return accounts.reduce((sum, acc) => sum + (acc.robuxBalance || 0), 0);
    }, [accounts, selectedIds]);
    const [validationProgress, setValidationProgress] = useState<{
      current: number;
      total: number;
    } | null>(null);
    const [validationStatus, setValidationStatus] = useState<
      "validating" | "ratelimited" | null
    >(null);
    const handleValidateAccounts = async () => {
      if (validationRun.current.running) return;
      const accountsToValidate = selectedAccounts.map((account) => ({
        ...account,
      }));
      if (accountsToValidate.length === 0) return;
      const run = { running: true, cancelled: false };
      validationRun.current = run;
      setIsValidating(true);
      setValidationProgress({ current: 0, total: accountsToValidate.length });
      setValidationStatus("validating");
      const changes: ValidationChange[] = [];
      let validCount = 0;
      let invalidCount = 0;
      let unavailableCount = 0;
      try {
        for (const account of accountsToValidate) {
          if (run.cancelled) break;
          const result = await validateAccount(account, {
            validateCookie: (cookie) =>
              bulkOperationLimiter.execute(() => api.validateCookie(cookie)),
            getExtendedUserDetails: (cookie, userId) =>
              api.getExtendedUserDetails(cookie, userId),
          });
          if (!mounted.current) return;
          if (result.status === "valid") validCount++;
          else if (result.status === "invalid") invalidCount++;
          else unavailableCount++;
          if (result.changes)
            changes.push({
              id: account.id,
              cookie: account.cookie,
              changes: result.changes,
            });
          setValidationStatus(
            result.rateLimited ? "ratelimited" : "validating",
          );
          setValidationProgress({
            current: validCount + invalidCount + unavailableCount,
            total: accountsToValidate.length,
          });
          // Stop on rate limiting rather than repeatedly invalidating or retrying the remaining accounts.
          if (result.rateLimited) break;
        }
        if (changes.length > 0)
          onAccountsChange(
            mergeValidationChanges(latestAccounts.current, changes),
          );
        const processed = validCount + invalidCount + unavailableCount;
        const remaining = accountsToValidate.length - processed;
        showNotification(
          `${run.cancelled ? "Validation stopped" : "Validation complete"}. ${validCount} valid, ${invalidCount} invalid${unavailableCount ? `, ${unavailableCount} could not be checked` : ""}${remaining ? `, ${remaining} not checked` : ""}.`,
          invalidCount > 0
            ? "error"
            : unavailableCount > 0 || remaining > 0
              ? "warning"
              : "success",
        );
      } finally {
        run.running = false;
        if (mounted.current) {
          setIsValidating(false);
          setValidationProgress(null);
          setValidationStatus(null);
        }
      }
    };
    return (
      <div className="flex flex-col h-full bg-[var(--color-app-bg)] relative overflow-hidden font-sans text-[var(--color-text-secondary)]">
        <AccountsToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          filteredAccountsCount={filteredAccounts.length}
          selectedCount={selectedAccounts.length}
          hiddenSelectedCount={selectedAccounts.length - visibleSelectedCount}
          onClearSelection={() => setSelectedIds(new Set())}
          viewMode={viewMode}
          onViewModeToggle={handleViewModeToggle}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          onAddAccount={() => openModal("addAccount")}
          onToggleSelectAll={toggleSelectAll}
          allSelected={allSelected}
          isIndeterminate={isIndeterminate}
          totalRobux={privacyMode ? 0 : totalRobux}
          onBulkSettingsClick={() => setIsBulkSettingsOpen(true)}
          onValidateAccountsClick={handleValidateAccounts}
          isValidating={isValidating}
          validationProgress={validationProgress}
          validationStatus={validationStatus}
        />

        <BulkRobloxSettingsModal
          isOpen={isBulkSettingsOpen}
          onClose={() => setIsBulkSettingsOpen(false)}
          selectedAccounts={accounts.filter((a) => selectedIds.has(a.id))}
          onSuccess={() => {}}
        />

        <ChangeDisplayNameModal
          accounts={accounts}
          selectedIds={selectedIds}
          onAccountsChange={onAccountsChange}
        />

        <div className="flex-1 overflow-hidden relative bg-[var(--color-surface)]">
          {filteredAccounts.length === 0 ? (
            <div className="h-full flex items-center justify-center p-8">
              {accounts.length === 0 ? (
                <AccountsEmptyState
                  onAddAccount={() => openModal("addAccount")}
                />
              ) : (
                <EmptyState
                  title="No accounts match"
                  description="Try adjusting your search or clearing the filter."
                  action={
                    isFiltering ? (
                      <button
                        onClick={() => {
                          setStatusFilter("All");
                          setSearchQuery("");
                        }}
                        className="pressable text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] underline mt-1 transition-colors"
                      >
                        Clear filters
                      </button>
                    ) : undefined
                  }
                  className="animate-panel-in"
                />
              )}
            </div>
          ) : viewMode === "list" ? (
            <AccountListView
              accounts={filteredAccounts}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              onMenuOpen={handleMenuOpen}
              onInfoOpen={handleInfoOpen}
              onMoveAccount={!isFiltering ? handleMoveAccount : undefined}
              voiceBanInfo={voiceBanInfo}
              privacyMode={privacyMode}
            />
          ) : (
            <AccountGridView
              accounts={filteredAccounts}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              onMenuOpen={handleMenuOpen}
              onInfoOpen={handleInfoOpen}
              onMoveAccount={!isFiltering ? handleMoveAccount : undefined}
              voiceBanInfo={voiceBanInfo}
              privacyMode={privacyMode}
            />
          )}
        </div>
      </div>
    );
  },
);
export default AccountsTab;
