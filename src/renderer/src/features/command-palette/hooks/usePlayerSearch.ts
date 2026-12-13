import { api } from "@renderer/api";
import type { Friend } from "@renderer/types";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

export interface PlayerSearchResult {
  type: "player";
  id: number;
  name: string;
  displayName: string;
  hasVerifiedBadge?: boolean;
  isFriend?: boolean;
  avatarUrl?: string;
}

const EMPTY_FRIENDS: Friend[] = [];

export function usePlayerSearch(
  query: string,
  lookup: string,
  friends: Friend[] = EMPTY_FRIENDS,
) {
  const matchingFriends = useMemo(() => {
    const normalized = query.toLowerCase();
    if (normalized.length < 2) return [];
    return friends
      .filter(
        (friend) =>
          friend.username.toLowerCase().includes(normalized) ||
          friend.displayName.toLowerCase().includes(normalized),
      )
      .slice(0, 5)
      .map(
        (friend): PlayerSearchResult => ({
          type: "player",
          id: Number(friend.userId),
          name: friend.username,
          displayName: friend.displayName,
          isFriend: true,
          avatarUrl: friend.avatarUrl,
        }),
      );
  }, [friends, query]);

  const {
    data: user,
    isFetching,
    isError,
  } = useQuery({
    queryKey: ["command-palette", "player", lookup],
    queryFn: () => api.getUserByUsername(lookup),
    enabled: lookup.length >= 2,
    staleTime: 60_000,
    retry: false,
  });
  const { data: avatars } = useQuery({
    queryKey: ["command-palette", "player-avatar", user?.id],
    queryFn: () => (user ? api.getBatchUserAvatars([user.id], "150x150") : {}),
    enabled: Boolean(user),
    staleTime: 60_000,
    retry: false,
  });

  const result = useMemo<PlayerSearchResult | null>(
    () =>
      user
        ? {
            type: "player",
            id: user.id,
            name: user.name,
            displayName: user.displayName,
            isFriend: friends.some(
              (friend) => friend.userId === String(user.id),
            ),
            avatarUrl: avatars?.[user.id] || undefined,
          }
        : null,
    [avatars, friends, user],
  );

  return { result, matchingFriends, isLoading: isFetching, isError };
}
