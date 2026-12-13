import { api } from "@renderer/api";
import { Account } from "@renderer/types";
import { VoiceSettings } from "@shared/ipc-schemas";
import { useQueries, UseQueryResult } from "@tanstack/react-query";
import { useMemo } from "react";
import { queryKeys } from "../../../../../shared/queryKeys";
export const useVoiceSettingsForAccounts = (accounts: Account[]) => {
  const accountsWithCookies = useMemo(
    () => accounts.filter((acc) => acc.cookie),
    [accounts],
  );
  const voiceQueries = useQueries({
    queries: accountsWithCookies.map((account) => ({
      queryKey: queryKeys.accounts.voice(account.cookie!),
      queryFn: () => api.getVoiceSettings(account.cookie!),
      enabled: !!account.cookie,
      staleTime: 10 * 60 * 1000,
      refetchInterval: 10 * 60 * 1000,
      retry: false,
      refetchOnWindowFocus: false,
    })),
  }) as UseQueryResult<VoiceSettings | undefined>[];
  const statusByAccountId = useMemo(() => {
    const map: Record<string, VoiceSettings> = {};
    voiceQueries.forEach((query, index) => {
      const account = accountsWithCookies[index];
      if (account && query.data) {
        map[account.id] = query.data;
      }
    });
    return map;
  }, [accountsWithCookies, voiceQueries]);
  const isLoading = voiceQueries.some((query) => query.isLoading);
  const isFetching = voiceQueries.some((query) => query.isFetching);
  return { statusByAccountId, isLoading, isFetching };
};
