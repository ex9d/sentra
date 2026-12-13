import { api } from "@renderer/api";
import type { Account } from "@renderer/types";
import {
  AssetDetails,
  type MarketplaceItemType,
  RecommendationItem,
  recommendationsSchema,
  thumbnailBatchSchema,
} from "@shared/ipc-schemas/avatar";
import { queryKeys } from "@shared/queryKeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { normalizeAssetDetails } from "../utils/assetNormalization";

const EMPTY_RECOMMENDATIONS: RecommendationItem[] = [];
const EMPTY_RECOMMENDATION_THUMBNAILS = new Map<number, string>();
interface UseAssetDetailsQueryOptions {
  assetId: number | null;
  cookie: string | undefined;
  itemType?: MarketplaceItemType;
  enabled?: boolean;
}
export function useAssetDetailsQuery({
  assetId,
  cookie,
  itemType = "Asset",
  enabled = true,
}: UseAssetDetailsQueryOptions) {
  return useQuery({
    queryKey: [...queryKeys.assets.details(assetId || 0), itemType, cookie],
    queryFn: async () => {
      if (!assetId) throw new Error("Missing assetId");
      return normalizeAssetDetails(
        await api.getAssetDetails(cookie, assetId, itemType),
      );
    },
    enabled: enabled && !!assetId,
    staleTime: 2 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
}
export function useAssetRecommendationsQuery({
  assetId,
  cookie,
  enabled = true,
}: UseAssetDetailsQueryOptions) {
  const queryClient = useQueryClient();
  const accountId =
    queryClient
      .getQueryData<Account[]>(queryKeys.accounts.list())
      ?.find((account) => cookie && account.cookie === cookie)?.id ??
    cookie?.match(/^sentra-account:(.+)$/)?.[1];
  // Saved account IDs share their own cache. Unsaved credentials use a local
  // opaque scope, without putting a sign-in cookie in a query key.
  const accountKey = useMemo(
    () =>
      accountId
        ? `account:${accountId}`
        : cookie
          ? `session:${crypto.randomUUID()}`
          : "public",
    [accountId, cookie],
  );
  const scope = JSON.stringify([assetId, accountKey]);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [recommendations, setRecommendations] = useState<RecommendationItem[]>(
    [],
  );
  const [thumbnails, setThumbnails] = useState<Map<number, string>>(new Map());
  const query = useQuery({
    queryKey: [...queryKeys.assets.recommendations(assetId || 0), accountKey],
    queryFn: async () => {
      if (!assetId) throw new Error("Missing assetId");
      const data = await api.getAssetRecommendations(cookie || "", assetId);
      const parsed = recommendationsSchema.safeParse(data);
      if (!parsed.success) {
        console.warn(
          "[useAssetRecommendationsQuery] Validation warning:",
          parsed.error.issues,
        );
      }
      return data;
    },
    enabled: enabled && !!assetId && !!cookie,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
  useEffect(() => {
    let cancelled = false;
    const cleanup = () => {
      cancelled = true;
    };
    setLoadedScope(scope);
    setRecommendations([]);
    setThumbnails(new Map());
    if (
      !enabled ||
      !assetId ||
      !query.data?.data ||
      !Array.isArray(query.data.data) ||
      !cookie
    )
      return cleanup;
    const recIds = query.data.data.filter(
      (id: any) => typeof id === "number",
    ) as number[];
    if (recIds.length === 0) return cleanup;
    const placeholders: RecommendationItem[] = recIds.map((id: number) => ({
      id,
      name: "Loading...",
      price: null,
      itemType: "Asset",
      assetType: "Asset",
    }));
    setRecommendations(placeholders);
    api
      .getBatchAssetDetails(cookie, recIds)
      .then((batchResults: any[]) => {
        if (cancelled) return;
        const detailsMap = new Map(batchResults.map((d: any) => [d.id, d]));
        const updatedItems = placeholders.map((item) => {
          const d = detailsMap.get(item.id);
          if (d) {
            const isLimited =
              d.totalQuantity !== null &&
              d.totalQuantity !== undefined &&
              d.totalQuantity > 0;
            const isLimitedUnique = d.totalQuantity === 1;
            return {
              ...item,
              name: d.name || "Unknown",
              creatorName: d.creatorName,
              price: d.price,
              isLimited,
              isLimitedUnique,
              lowestPrice: d.lowestPrice,
              lowestResalePrice: d.lowestResalePrice,
              collectibleItemId: d.collectibleItemId,
              totalQuantity: d.totalQuantity,
              favoriteCount: d.favoriteCount,
            };
          }
          return item;
        });
        setRecommendations(updatedItems);
      })
      .catch((err: any) => {
        if (cancelled) return;
        console.error("Failed to fetch batch recommendation details:", err);
      });
    api
      .getBatchThumbnails(recIds)
      .then((res: any) => {
        if (cancelled) return;
        const parsed = thumbnailBatchSchema.safeParse(res);
        if (!parsed.success) {
          console.warn(
            "[useAssetRecommendationsQuery] Thumbnail validation warning:",
            parsed.error.issues,
          );
        }
        if (res.data) {
          setThumbnails((prev) => {
            if (cancelled) return prev;
            const newMap = new Map(prev);
            res.data.forEach((t: any) => {
              if (t.imageUrl) newMap.set(t.targetId, t.imageUrl);
            });
            return newMap;
          });
        }
      })
      .catch((err: any) => {
        if (cancelled) return;
        console.error("Failed to fetch recommendation thumbnails:", err);
      });
    return cleanup;
  }, [assetId, scope, query.data, cookie, enabled]);
  const isCurrent = enabled && loadedScope === scope;
  return {
    ...query,
    recommendations: isCurrent ? recommendations : EMPTY_RECOMMENDATIONS,
    recommendationThumbnails: isCurrent
      ? thumbnails
      : EMPTY_RECOMMENDATION_THUMBNAILS,
  };
}
interface UseAssetDetailsResult {
  details: AssetDetails | null;
  recommendations: RecommendationItem[];
  recommendationThumbnails: Map<number, string>;
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
}
export function useAssetDetailsWithRecommendations(
  assetId: number | null,
  cookie: string | undefined,
  isOpen: boolean,
  itemType: MarketplaceItemType = "Asset",
): UseAssetDetailsResult {
  const loadRecommendations =
    isOpen && itemType === "Asset" && Boolean(assetId && cookie);
  const detailsQuery = useAssetDetailsQuery({
    assetId,
    cookie,
    itemType,
    enabled: isOpen && !!assetId,
  });
  const recommendationsQuery = useAssetRecommendationsQuery({
    assetId,
    cookie,
    enabled: loadRecommendations,
  });
  const refetch = useCallback(() => {
    detailsQuery.refetch();
    if (loadRecommendations) recommendationsQuery.refetch();
  }, [detailsQuery, recommendationsQuery, loadRecommendations]);
  return {
    details: detailsQuery.data || null,
    recommendations: recommendationsQuery.recommendations,
    recommendationThumbnails: recommendationsQuery.recommendationThumbnails,
    isLoading: detailsQuery.isLoading,
    error: detailsQuery.error?.message || null,
    refetch,
  };
}
