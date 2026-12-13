import { api } from "@renderer/api";
import { Account, Friend } from "@renderer/types";
import { mapPresenceToStatus } from "@renderer/utils/statusUtils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../../../../shared/queryKeys";
export function useFriends(
  account: Account | null,
  options?: {
    forceRefresh?: boolean;
  },
) {
  const accountId = account?.id;
  const cookie = account?.cookie;
  const userId = account?.userId ? parseInt(account.userId) : undefined;
  return useQuery({
    queryKey: queryKeys.friends.list(accountId || ""),
    queryFn: async (): Promise<Friend[]> => {
      if (!cookie) return [];
      const queryAccountId = accountId;
      const fetchedFriends = await api.getFriends(
        cookie,
        userId,
        options?.forceRefresh,
      );
      if (accountId !== queryAccountId) return [];
      return fetchedFriends.map((f: any) => ({
        id: f.id,
        accountId: accountId!,
        displayName: f.displayName || f.username || `User ${f.userId || f.id}`,
        username: f.username || f.displayName || `user_${f.userId || f.id}`,
        userId: f.userId,
        avatarUrl: f.avatarUrl,
        status: mapPresenceToStatus(f.userPresenceType),
        description: f.description,
        gameActivity: f.placeId
          ? {
              name: f.lastLocation || "Unknown Game",
              placeId: f.placeId.toString(),
              jobId: f.gameId,
            }
          : undefined,
      }));
    },
    enabled: !!cookie && !!accountId,
    staleTime: 60 * 1000,
    refetchInterval: 60 * 1000,
  });
}
export function useFriendRequests(account: Account | null) {
  const cookie = account?.cookie;
  const accountId = account?.id;
  return useQuery({
    queryKey: queryKeys.friends.requests(accountId || ""),
    queryFn: () => api.getFriendRequests(cookie!),
    enabled: !!cookie && !!accountId,
    staleTime: 120 * 1000,
  });
}
export function useSendFriendRequest(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const capturedAccountId = account?.id;
  return useMutation({
    mutationFn: (targetUserId: number) => {
      if (!cookie) throw new Error("No cookie available");
      return api.sendFriendRequest(cookie, targetUserId);
    },
    onSuccess: () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.friends.list(capturedAccountId),
        });
      }
    },
  });
}
export function useAcceptFriendRequest(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const capturedAccountId = account?.id;
  return useMutation({
    mutationFn: (requesterUserId: number) => {
      if (!cookie) throw new Error("No cookie available");
      return api.acceptFriendRequest(cookie, requesterUserId);
    },
    onSuccess: () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.friends.list(capturedAccountId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.friends.requests(capturedAccountId),
        });
      }
    },
  });
}
export function useDeclineFriendRequest(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const capturedAccountId = account?.id;
  return useMutation({
    mutationFn: (requesterUserId: number) => {
      if (!cookie) throw new Error("No cookie available");
      return api.declineFriendRequest(cookie, requesterUserId);
    },
    onSuccess: () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.friends.requests(capturedAccountId),
        });
      }
    },
  });
}
export function useUnfriend(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  return useMutation({
    mutationFn: (targetUserId: number) => {
      if (!cookie) throw new Error("No cookie available");
      return api.unfriend(cookie, targetUserId);
    },
    onSuccess: () => {
      if (account?.id) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.friends.list(account.id),
        });
      }
    },
  });
}
