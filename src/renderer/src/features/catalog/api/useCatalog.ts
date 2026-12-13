import { api } from "@renderer/api";
import type {
  CatalogCategory,
  CatalogItemsSearchParams,
  CatalogItemsSearchResponse,
} from "@renderer/api/types";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { queryKeys } from "../../../../../shared/queryKeys";
import {
  catalogThumbnailKey,
  useCatalogStore,
  useSetCatalogThumbnails,
} from "../stores/useCatalogStore";
export function useCatalogNavigation() {
  return useQuery({
    queryKey: queryKeys.catalog.navigation(),
    queryFn: () => api.getCatalogNavigation() as Promise<CatalogCategory[]>,
    staleTime: 60 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}
export function useCatalogSearch(
  params: CatalogItemsSearchParams,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: queryKeys.catalog.search(params as Record<string, unknown>),
    queryFn: async ({ pageParam }) => {
      const searchParams = {
        ...params,
        cursor: pageParam || undefined,
        limit: params.limit || 120,
      };
      return api.searchCatalogItems(
        searchParams,
      ) as Promise<CatalogItemsSearchResponse>;
    },
    initialPageParam: "" as string,
    getNextPageParam: (lastPage) => lastPage.nextPageCursor || undefined,
    enabled,
    retry: (failureCount, error: any) => {
      if (error?.statusCode === 429 || error?.message?.includes("429")) {
        return failureCount < 3;
      }
      return false;
    },
    retryDelay: (attemptIndex, error: any) => {
      const retryAfter = error?.headers?.["retry-after"];
      if (retryAfter) {
        return parseInt(retryAfter, 10) * 1000;
      }
      return Math.min(1000 * Math.pow(2, attemptIndex + 1), 8000);
    },
    staleTime: 2 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}
export function useCatalogThumbnails(
  items: Array<{
    id: number;
    itemType: string;
  }>,
  enabled = true,
) {
  const thumbnails = useCatalogStore((state) => state.thumbnails);
  const setThumbnails = useSetCatalogThumbnails();
  const requestedItems = useMemo(() => {
    const unique = new Map<string, { id: number; itemType: string }>();
    for (const item of items) {
      const normalized = {
        id: item.id,
        itemType: item.itemType.toLowerCase() === "bundle" ? "Bundle" : "Asset",
      };
      unique.set(catalogThumbnailKey(normalized), normalized);
    }
    return [...unique.values()].sort(
      (left, right) =>
        left.itemType.localeCompare(right.itemType) || left.id - right.id,
    );
  }, [items]);
  const shouldFetch =
    enabled &&
    requestedItems.some((item) => !thumbnails[catalogThumbnailKey(item)]);
  return useQuery({
    queryKey: queryKeys.catalog.thumbnails(requestedItems),
    queryFn: async () => {
      // Keep the request key stable while individual thumbnails become ready.
      // A retry only requests unresolved items, without restarting its budget.
      const cached = useCatalogStore.getState().thumbnails;
      const pending = requestedItems.filter(
        (item) => !cached[catalogThumbnailKey(item)],
      );
      const groups = ["Asset", "Bundle"]
        .map((itemType) => pending.filter((item) => item.itemType === itemType))
        .filter((group) => group.length > 0);
      // The API returns numeric IDs. Separate types so equal Asset/Bundle IDs
      // cannot overwrite each other's response, and keep partial successes.
      const results = await Promise.allSettled(
        groups.map((group) => api.getCatalogThumbnails(group)),
      );
      const ready: Record<string, string> = {};
      results.forEach((result, index) => {
        if (result.status !== "fulfilled") return;
        for (const item of groups[index]) {
          const url = result.value[item.id];
          if (url?.trim()) ready[catalogThumbnailKey(item)] = url;
        }
      });
      if (Object.keys(ready).length > 0) setThumbnails(ready);
      const latest = useCatalogStore.getState().thumbnails;
      if (pending.some((item) => !latest[catalogThumbnailKey(item)])) {
        throw new Error(
          "Some catalog thumbnails are not ready. Reopen Catalog to retry.",
        );
      }
      return ready;
    },
    enabled: shouldFetch,
    retry: 3,
    retryDelay: (attemptIndex) => Math.min(2000 * 2 ** attemptIndex, 8000),
    staleTime: 0,
    gcTime: 10 * 60 * 1000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
export function useCatalogSearchSuggestions(prefix: string) {
  return useQuery({
    queryKey: queryKeys.catalog.suggestions(prefix),
    queryFn: async () => {
      try {
        const result = await api.getCatalogSearchSuggestions(prefix);
        return Array.isArray(result) ? result : [];
      } catch (err) {
        console.warn("[useCatalogSearch] Failed to fetch suggestions:", err);
        return [];
      }
    },
    enabled: prefix.length >= 2,
    staleTime: 5 * 60 * 1000,
    retry: 1,
    retryDelay: 500,
  });
}
