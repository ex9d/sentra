import { api } from "@renderer/api";
import { useNotification } from "@renderer/features/system/stores/useSnackbarStore";
import { useActiveTab } from "@renderer/stores/useUIStore";
import { Account } from "@renderer/types";
import {
  isActiveStatus,
  mapPresenceToStatus,
} from "@renderer/utils/statusUtils";
import type { BatchAccountStatus } from "@shared/ipc-schemas";
import { queryKeys } from "@shared/queryKeys";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import {
  prepareAccountImport,
  throwIfImportCancelled,
  type AccountImportOptions,
} from "../accountImport";
import { browserAuthError } from "../browserAuth";
export function useAccounts() {
  return useQuery({
    queryKey: queryKeys.accounts.list(),
    queryFn: async () => {
      const result = await api.getAccounts();
      return Array.isArray(result) ? result : [];
    },
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}
export function useAccountStats(cookie: string | undefined) {
  return useQuery({
    queryKey: queryKeys.accounts.stats(cookie || ""),
    queryFn: () => api.fetchAccountStats(cookie!),
    enabled: !!cookie,
    staleTime: 60 * 1000,
    refetchInterval: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}
export function useSaveAccounts() {
  const queryClient = useQueryClient();
  const { showNotification } = useNotification();
  return useMutation({
    scope: { id: "account-writes" },
    mutationFn: ({
      accounts,
      expectedAccounts,
      browserActivity,
    }: {
      accounts: Account[];
      expectedAccounts: Account[];
      browserActivity?: boolean;
    }) =>
      api.saveAccounts(accounts, expectedAccounts).catch((err) => {
        if (!browserActivity)
          console.error(
            "[useSaveAccounts] saveAccounts failed:",
            err instanceof Error ? err.message : String(err),
          );
        throw err;
      }),
    onMutate: async ({ accounts: newAccounts, expectedAccounts }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.accounts.list() });
      queryClient.setQueryData(queryKeys.accounts.list(), newAccounts);
      return { previousAccounts: expectedAccounts };
    },
    onSuccess: () => {},
    onError: (err, { browserActivity }) => {
      if (!browserActivity)
        console.error(
          "[useSaveAccounts] mutation failed, rolling back. Error:",
          err instanceof Error ? err.message : String(err),
        );
      void queryClient.invalidateQueries({
        queryKey: queryKeys.accounts.list(),
      });
      showNotification(
        browserActivity
          ? browserAuthError(err, "Browser activity could not be saved.")
          : err instanceof Error
            ? err.message
            : "Account changes could not be saved",
        "error",
      );
    },
  });
}
export function useAccountsManager() {
  const queryClient = useQueryClient();
  const { data: accounts = [], isLoading } = useAccounts();
  const { mutate: saveAccounts } = useSaveAccounts();
  const { showNotification } = useNotification();
  const { mutateAsync: importAccount } = useMutation({
    scope: { id: "account-writes" },
    mutationFn: async ({
      account,
      options,
    }: {
      account: Account;
      options: AccountImportOptions;
    }) => {
      throwIfImportCancelled(options.signal);
      // Read when this queued write actually runs. A stale renderer snapshot must
      // not remove accounts or metadata saved by another window or earlier write.
      const currentAccounts = await api.getAccounts();
      throwIfImportCancelled(options.signal);
      const plan = prepareAccountImport(
        currentAccounts,
        account,
        options.mode ?? "add",
        options.expectedAccountId,
      );
      await api.saveAccounts(plan.accounts, currentAccounts);
      return plan.result;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.accounts.list(),
      });
    },
    onError: async (error, { account, options }) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.accounts.list(),
      });
      if (error instanceof Error && error.name === "AbortError") return;
      showNotification(
        account.importedVia === "browser" || options.mode === "refresh"
          ? browserAuthError(
              error,
              "The sign-in could not be saved. Try again.",
            )
          : error instanceof Error
            ? error.message
            : "Account changes could not be saved",
        "error",
      );
    },
  });
  const setAccounts = useCallback(
    (
      newAccountsOrUpdater: Account[] | ((prev: Account[]) => Account[]),
      options?: { browserActivity?: boolean },
    ) => {
      const currentAccounts =
        queryClient.getQueryData<Account[]>(queryKeys.accounts.list()) || [];
      const safeCurrentAccounts = Array.isArray(currentAccounts)
        ? currentAccounts
        : [];
      const newAccounts =
        typeof newAccountsOrUpdater === "function"
          ? newAccountsOrUpdater(safeCurrentAccounts)
          : newAccountsOrUpdater;
      const safeNewAccounts = Array.isArray(newAccounts) ? newAccounts : [];
      queryClient.setQueryData(queryKeys.accounts.list(), safeNewAccounts);
      saveAccounts({
        accounts: safeNewAccounts,
        expectedAccounts: safeCurrentAccounts,
        browserActivity: options?.browserActivity,
      });
    },
    [queryClient, saveAccounts],
  );
  const addAccount = useCallback(
    (account: Account, options: AccountImportOptions = {}) =>
      importAccount({ account, options }),
    [importAccount],
  );
  const removeAccount = useCallback(
    (id: string) => {
      setAccounts((prev) => prev.filter((acc) => acc.id !== id));
    },
    [setAccounts],
  );
  const updateAccount = useCallback(
    (id: string, updates: Partial<Account>) => {
      setAccounts((prev) =>
        prev.map((acc) => (acc.id === id ? { ...acc, ...updates } : acc)),
      );
    },
    [setAccounts],
  );
  const moveAccount = useCallback(
    (fromId: string, toId: string) => {
      setAccounts((prev) => {
        const fromIndex = prev.findIndex((a) => a.id === fromId);
        const toIndex = prev.findIndex((a) => a.id === toId);
        if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex)
          return prev;
        const newAccounts = [...prev];
        const [movedAccount] = newAccounts.splice(fromIndex, 1);
        newAccounts.splice(toIndex, 0, movedAccount);
        return newAccounts;
      });
    },
    [setAccounts],
  );
  return {
    accounts,
    isLoading,
    setAccounts,
    addAccount,
    removeAccount,
    updateAccount,
    moveAccount,
  };
}
export function useAccountStatuses(
  accounts: Account[],
  options?: {
    enabled?: boolean;
    refetchInterval?: number;
  },
) {
  const cookies = accounts
    .filter((acc) => acc.cookie)
    .map((acc) => acc.cookie!);
  const sortedCookies = [...cookies].sort();
  return useQuery({
    queryKey: queryKeys.accounts.statuses(sortedCookies),
    queryFn: () => api.getBatchAccountStatuses(cookies),
    enabled: cookies.length > 0 && (options?.enabled ?? true),
    refetchInterval: options?.refetchInterval ?? 5000,
    staleTime: 8000,
    refetchOnWindowFocus: false,
  });
}
export function updateAccountsWithStatuses(
  accounts: Account[],
  batchResults: BatchAccountStatus,
): {
  accounts: Account[];
  hasChanges: boolean;
} {
  let hasChanges = false;
  const now = new Date();
  const updatedAccounts = accounts.map((acc) => {
    if (!acc.cookie) return acc;
    const result = batchResults[acc.cookie];
    if (
      !result?.presence ||
      (acc.userId && acc.userId !== String(result.userId))
    )
      return acc;
    const newStatus = mapPresenceToStatus(result.presence.userPresenceType);
    const statusChanged = acc.status !== newStatus;
    const isCurrentlyActive = isActiveStatus(newStatus);
    if (isCurrentlyActive) {
      const lastActiveTime = Date.parse(acc.lastActive);
      const shouldUpdateTimestamp =
        !Number.isFinite(lastActiveTime) ||
        now.getTime() - lastActiveTime >= 5 * 60 * 1000;
      if (shouldUpdateTimestamp || statusChanged) {
        hasChanges = true;
        return { ...acc, status: newStatus, lastActive: now.toISOString() };
      }
    }
    if (statusChanged) {
      hasChanges = true;
      return { ...acc, status: newStatus };
    }
    return acc;
  });
  return { accounts: updatedAccounts, hasChanges };
}
export function useAccountStatusPolling() {
  const queryClient = useQueryClient();
  const activeTab = useActiveTab();
  const accounts =
    queryClient.getQueryData<Account[]>(queryKeys.accounts.list()) || [];
  const pollInterval = activeTab === "Accounts" ? 30000 : 5 * 60 * 1000;
  const { data: batchResults, dataUpdatedAt } = useAccountStatuses(accounts, {
    enabled: accounts.length > 0,
    refetchInterval: pollInterval,
  });
  useEffect(() => {
    if (!batchResults) return;
    const currentAccounts =
      queryClient.getQueryData<Account[]>(queryKeys.accounts.list()) || [];
    if (currentAccounts.length === 0) return;
    const { accounts: updatedAccounts, hasChanges } =
      updateAccountsWithStatuses(currentAccounts, batchResults);
    if (hasChanges)
      queryClient.setQueryData(queryKeys.accounts.list(), updatedAccounts);
    // Identical successful polls may reuse the same presence object.
  }, [batchResults, dataUpdatedAt, queryClient]);
}
