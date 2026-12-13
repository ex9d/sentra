import { api } from "@renderer/api";
import { GameServer } from "@renderer/types";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { queryKeys } from "../../../../../shared/queryKeys";
interface GameServersResponse {
  data: GameServer[];
  nextPageCursor: string | null;
}
export function useGameServers(
  placeId: string,
  excludeFullGames: boolean,
  enabled: boolean = true,
  sortOrder: "Asc" | "Desc" = "Desc",
) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.servers.list(placeId, excludeFullGames), sortOrder],
    queryFn: async ({ pageParam }): Promise<GameServersResponse> => {
      const result = await api.getGameServers(
        placeId,
        pageParam as string | undefined,
        10,
        sortOrder,
        excludeFullGames,
      );
      if (result && result.data) {
        const mappedServers: GameServer[] = result.data.map((s) => ({
          id: s.id,
          placeId: placeId,
          playing: s.playing,
          maxPlayers: s.maxPlayers,
          ping: s.ping ?? -1,
          fps: s.fps ?? -1,
          region: "Unknown",
        }));
        return {
          data: mappedServers,
          nextPageCursor: result.nextPageCursor || null,
        };
      }
      return { data: [], nextPageCursor: null };
    },
    getNextPageParam: (lastPage, _pages, _lastParam, pageParams) =>
      lastPage.nextPageCursor && !pageParams.includes(lastPage.nextPageCursor)
        ? lastPage.nextPageCursor
        : undefined,
    enabled: enabled && !!placeId.trim(),
    refetchInterval: 30_000,
    staleTime: 15_000,
    initialPageParam: undefined as string | undefined,
  });
}
export function useGameName(placeId: string, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.servers.gameName(placeId),
    queryFn: async () => {
      const games = await api.getGamesByPlaceIds([placeId]);
      if (games && games.length > 0 && games[0].name) {
        return games[0].name;
      }
      return null;
    },
    enabled: enabled && !!placeId.trim(),
    staleTime: 5 * 60 * 1000,
  });
}
