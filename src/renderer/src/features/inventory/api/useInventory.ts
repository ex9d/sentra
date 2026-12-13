import { api } from "@renderer/api";
import { InventoryPage } from "@shared/ipc-schemas/avatar";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { queryKeys } from "../../../../../shared/queryKeys";
import { useInventoryStore } from "../stores/useInventoryStore";
export interface UseInventoryV2Params {
  cookie: string | undefined;
  userId: number | undefined;
  assetTypes: string[];
  sortOrder?: "Asc" | "Desc";
  limit?: number;
  enabled?: boolean;
}
export function useInventoryV2({
  cookie,
  userId,
  assetTypes,
  sortOrder = "Desc",
  limit = 100,
  enabled = true,
}: UseInventoryV2Params) {
  return useInfiniteQuery({
    queryKey: queryKeys.inventory.v2(
      cookie || "",
      userId || 0,
      assetTypes,
      sortOrder,
    ),
    queryFn: async ({ pageParam }): Promise<InventoryPage> => {
      if (!cookie || !userId) {
        return { previousPageCursor: null, nextPageCursor: null, data: [] };
      }
      const result = await api.getInventoryV2(
        cookie,
        userId,
        assetTypes,
        pageParam as string | undefined,
        limit,
        sortOrder,
      );
      return result;
    },
    enabled: enabled && !!cookie && !!userId,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextPageCursor || undefined,
    staleTime: 60 * 1000,
  });
}
export function useInventoryV2SinglePage({
  cookie,
  userId,
  assetTypes,
  sortOrder = "Desc",
  limit = 100,
  enabled = true,
}: UseInventoryV2Params) {
  return useQuery({
    queryKey: queryKeys.inventory.v2(
      cookie || "",
      userId || 0,
      assetTypes,
      sortOrder,
    ),
    queryFn: async (): Promise<InventoryPage> => {
      if (!cookie || !userId) {
        return { previousPageCursor: null, nextPageCursor: null, data: [] };
      }
      return await api.getInventoryV2(
        cookie,
        userId,
        assetTypes,
        undefined,
        limit,
        sortOrder,
      );
    },
    enabled: enabled && !!cookie && !!userId,
    staleTime: 60 * 1000,
  });
}
export function useInventoryThumbnails(assetIds: number[], enabled = true) {
  const thumbnails = useInventoryStore((state) => state.thumbnails);
  const setThumbnails = useInventoryStore((state) => state.setThumbnails);
  const markAsFetched = useInventoryStore((state) => state.markAsFetched);
  const fetchedIds = useInventoryStore((state) => state.fetchedIds);
  const missingIds = useMemo(() => {
    return assetIds.filter(
      (id) => thumbnails[id] === undefined && !fetchedIds.has(id),
    );
  }, [assetIds, thumbnails, fetchedIds]);
  const sortedMissingIds = useMemo(
    () => [...missingIds].sort((a, b) => a - b),
    [missingIds],
  );
  const query = useQuery({
    queryKey: queryKeys.inventory.thumbnails(sortedMissingIds),
    queryFn: async () => {
      if (sortedMissingIds.length === 0) return {};
      try {
        const result = await api.getBatchThumbnails(sortedMissingIds, "Asset");
        const newThumbnails: Record<number, string> = {};
        result.data.forEach((thumb) => {
          if (thumb.imageUrl) {
            newThumbnails[thumb.targetId] = thumb.imageUrl;
          }
        });
        return newThumbnails;
      } catch (error) {
        console.error("Failed to fetch inventory thumbnails:", error);
        throw error;
      }
    },
    enabled: enabled && sortedMissingIds.length > 0,
    staleTime: Infinity,
    gcTime: 10 * 60 * 1000,
    retry: 2,
    retryDelay: (attemptIndex) =>
      Math.min(1000 * Math.pow(2, attemptIndex), 5000),
  });
  useEffect(() => {
    if (query.data && Object.keys(query.data).length > 0) {
      setThumbnails(query.data);
    }
    // Only remember successful batches. Marking a failed batch as fetched
    // permanently suppresses retries and leaves those items without artwork.
    if (query.isSuccess && sortedMissingIds.length > 0) {
      markAsFetched(sortedMissingIds);
    }
  }, [
    query.data,
    query.isSuccess,
    sortedMissingIds,
    setThumbnails,
    markAsFetched,
  ]);
  return {
    thumbnails,
    isLoading: query.isLoading,
    error: query.error,
  };
}
