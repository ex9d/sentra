import { api } from "@renderer/api";
import type { Account } from "@renderer/types";
import {
  type GroupMembersResponse,
  type GroupRoleMembersResponse,
  type GroupStoreResponse,
  type GroupWallPostsResponse,
} from "@shared/ipc-schemas/games";
import { queryKeys } from "@shared/queryKeys";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
export interface GroupMembership {
  group: {
    id: number;
    name: string;
    description?: string | null;
    owner?: any;
    memberCount?: number;
    hasVerifiedBadge?: boolean;
  };
  role: {
    id: number;
    name: string;
    rank: number;
  };
  isPrimaryGroup?: boolean;
  thumbnail?: string;
}
export interface PendingGroupRequest {
  group: {
    id: number;
    name: string;
    description?: string | null;
    owner?: any;
    memberCount?: number;
    hasVerifiedBadge?: boolean;
  };
  created?: string;
  thumbnail?: string;
}
export interface GroupDetails {
  id: number;
  name: string;
  description?: string | null;
  owner?: {
    hasVerifiedBadge?: boolean;
    userId?: number;
    username?: string;
    displayName?: string;
  } | null;
  shout?: {
    body?: string;
    poster?: any;
    created: string;
    updated: string;
  } | null;
  memberCount?: number;
  isBuildersClubOnly?: boolean;
  publicEntryAllowed?: boolean;
  hasVerifiedBadge?: boolean;
  hasSocialModules?: boolean;
  isLocked?: boolean;
}
export interface GroupRole {
  id: number;
  name: string;
  rank: number;
  memberCount?: number;
}
export interface GroupGame {
  id: number;
  name: string;
  description?: string | null;
  creator?: {
    id: number;
    type: string;
  };
  rootPlace?: {
    id: number;
    type: string;
  };
  created?: string;
  updated?: string;
  placeVisits?: number;
  thumbnailUrl?: string;
}
export interface GroupSocialLink {
  id: number;
  type: string;
  url: string;
  title: string;
}
export function useJoinedGroups(userId: number | null) {
  return useQuery({
    queryKey: queryKeys.groups.userGroups(userId || 0),
    queryFn: async (): Promise<GroupMembership[]> => {
      if (!userId) return [];
      const groups = await api.getUserGroupsFull(userId);
      if (groups.length === 0) return [];
      const groupIds = groups.map((g: any) => g.group.id);
      const thumbnails = await api.getGroupThumbnails(groupIds);
      return groups.map((g: any) => ({
        ...g,
        thumbnail: thumbnails[g.group.id] || "",
      }));
    },
    enabled: !!userId,
    staleTime: 60 * 1000,
  });
}
export function usePendingGroups(account: Account | null) {
  return useQuery({
    queryKey: queryKeys.groups.pending(account?.id || ""),
    queryFn: async (): Promise<PendingGroupRequest[]> => {
      if (!account?.cookie) return [];
      const pendingGroups = await api.getPendingGroupRequests(account.cookie);
      if (pendingGroups.length === 0) return [];
      const groupIds = pendingGroups.map((g: any) => g.group.id);
      const thumbnails = await api.getGroupThumbnails(groupIds);
      return pendingGroups.map((g: any) => ({
        ...g,
        thumbnail: thumbnails[g.group.id] || "",
      }));
    },
    enabled: !!account?.cookie,
    staleTime: 30 * 1000,
  });
}
export function useGroupDetails(groupId: number | null, cookie?: string) {
  return useQuery({
    queryKey: queryKeys.groups.details(groupId || 0),
    queryFn: async (): Promise<GroupDetails | null> => {
      if (!groupId) return null;
      return api.getGroupDetails(groupId, cookie);
    },
    enabled: !!groupId,
    staleTime: 60 * 1000,
  });
}
export function useGroupRoles(groupId: number | null) {
  return useQuery({
    queryKey: queryKeys.groups.roles(groupId || 0),
    queryFn: async () => {
      if (!groupId) return null;
      return api.getGroupRoles(groupId);
    },
    enabled: !!groupId,
    staleTime: 5 * 60 * 1000,
  });
}
export function useGroupGames(groupId: number | null) {
  return useQuery({
    queryKey: queryKeys.groups.games(groupId || 0),
    queryFn: async (): Promise<GroupGame[]> => {
      if (!groupId) return [];
      const response = await api.getGroupGames(groupId);
      const games = response.data || [];
      if (games.length === 0) return games;
      const universeIds = games.map((g: any) => g.id);
      try {
        const iconUrls = await Promise.all(
          universeIds.map((universeId: number) =>
            api.getGameIconThumbnail(universeId).catch(() => null),
          ),
        );
        return games.map((game: any, index: number) => ({
          ...game,
          thumbnailUrl: iconUrls[index] || "",
        }));
      } catch {
        return games;
      }
    },
    enabled: !!groupId,
    staleTime: 2 * 60 * 1000,
  });
}
export function useGroupSocialLinks(
  account: Account | null,
  groupId: number | null,
) {
  return useQuery({
    queryKey: queryKeys.groups.socialLinks(groupId || 0),
    queryFn: async (): Promise<GroupSocialLink[]> => {
      if (!groupId || !account?.cookie) return [];
      return api.getGroupSocialLinks(account.cookie, groupId);
    },
    enabled: !!groupId && !!account?.cookie,
    staleTime: 5 * 60 * 1000,
  });
}
export function useGroupWallPosts(groupId: number | null) {
  return useQuery({
    queryKey: queryKeys.groups.wall(groupId || 0),
    queryFn: async (): Promise<GroupWallPostsResponse> => {
      if (!groupId) return { data: [] };
      try {
        return await api.getGroupWallPosts(groupId);
      } catch (error: any) {
        if (
          error?.message?.includes("403") ||
          error?.message?.includes("429")
        ) {
          throw new Error("Wall access denied");
        }
        throw error;
      }
    },
    enabled: !!groupId,
    staleTime: 30 * 1000,
    retry: (failureCount, error: any) => {
      if (error?.message?.includes("Wall access denied")) return false;
      return failureCount < 2;
    },
  });
}
export function useGroupMembers(groupId: number | null, roleId?: number) {
  return useQuery({
    queryKey: queryKeys.groups.members(groupId || 0, roleId),
    queryFn: async (): Promise<
      GroupMembersResponse | GroupRoleMembersResponse
    > => {
      if (!groupId) return { data: [] };
      return api.getGroupMembers(groupId, undefined, undefined, roleId);
    },
    enabled: !!groupId,
    staleTime: 60 * 1000,
  });
}
export function useCancelPendingRequest(account: Account | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: number) => {
      if (!account?.cookie) throw new Error("No account cookie");
      const result = await api.cancelPendingGroupRequest(
        account.cookie,
        groupId,
      );
      if (!result || (typeof result === "object" && "error" in result)) {
        throw new Error(
          typeof result === "object" && "error" in result
            ? String(result.error)
            : "Failed to cancel pending group request",
        );
      }
      return result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.groups.pending(account?.id || ""),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.groups.userGroups(
          account?.id ? parseInt(account.id) : 0,
        ),
      });
    },
    onError: (error) => {
      console.error("[useCancelPendingRequest] Error:", error);
    },
  });
}
export function useLeaveGroup(account: Account | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: number) => {
      if (!account?.cookie) throw new Error("No account cookie");
      return api.leaveGroup(account.cookie, groupId);
    },
    onSuccess: () => {
      if (account?.userId) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.groups.userGroups(parseInt(account.userId)),
        });
      }
    },
  });
}
export function useGroupStore(
  groupId: number | null,
  keyword?: string,
  cookie?: string,
) {
  return useInfiniteQuery({
    queryKey: queryKeys.groups.store(groupId || 0, keyword),
    queryFn: async ({ pageParam }): Promise<GroupStoreResponse> => {
      if (!groupId) return { data: [] };
      return api.searchGroupStore(
        groupId,
        keyword,
        pageParam || undefined,
        60,
        cookie,
      );
    },
    initialPageParam: "" as string,
    getNextPageParam: (lastPage) => lastPage.nextPageCursor || undefined,
    enabled: !!groupId,
    staleTime: 30 * 1000,
  });
}
export function useBatchUserAvatars(
  userIds: number[],
  size: string = "150x150",
) {
  const sortedUniqueIds = [...new Set(userIds)].sort((a, b) => a - b);
  return useQuery({
    queryKey: queryKeys.thumbnails.userAvatars(sortedUniqueIds, size),
    queryFn: async (): Promise<Record<number, string>> => {
      if (sortedUniqueIds.length === 0) return {};
      const result = await api.getBatchUserAvatars(sortedUniqueIds, size);
      const filtered: Record<number, string> = {};
      for (const [key, value] of Object.entries(result)) {
        if (value !== null && value !== undefined) {
          filtered[parseInt(key)] = value;
        }
      }
      return filtered;
    },
    enabled: sortedUniqueIds.length > 0,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
}
