import { api } from "@renderer/api";
import { useSnackbarStore } from "@renderer/features/system/stores/useSnackbarStore";
import { Account } from "@renderer/types";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { queryKeys } from "../../../../../shared/queryKeys";
import { avatar3DKeys } from "../hooks/useAvatar3DManifest";
const ASSET_TYPE_MAP: Record<number, string> = {
  2: "TShirt",
  8: "Hat",
  11: "Shirt",
  12: "Pants",
  17: "Head",
  18: "Face",
  19: "Gear",
  27: "Torso",
  28: "RightArm",
  29: "LeftArm",
  30: "LeftLeg",
  31: "RightLeg",
  41: "HairAccessory",
  42: "FaceAccessory",
  43: "NeckAccessory",
  44: "ShoulderAccessory",
  45: "FrontAccessory",
  46: "BackAccessory",
  47: "WaistAccessory",
  48: "ClimbAnimation",
  50: "FallAnimation",
  51: "IdleAnimation",
  52: "JumpAnimation",
  53: "RunAnimation",
  54: "SwimAnimation",
  55: "WalkAnimation",
  61: "EmoteAnimation",
  64: "TShirtAccessory",
  65: "ShirtAccessory",
  66: "PantsAccessory",
  67: "JacketAccessory",
  68: "SweaterAccessory",
  69: "ShortsAccessory",
  70: "LeftShoeAccessory",
  71: "RightShoeAccessory",
  72: "DressSkirtAccessory",
  79: "DynamicHead",
};
const mapAssetTypeIds = (ids: number[]): string[] => {
  return ids.map((id) => ASSET_TYPE_MAP[id]).filter(Boolean);
};
const headshotRefreshInFlight = new Set<number>();
const headshotLastRefreshAt = new Map<number, number>();
const refreshAccountAvatarHeadshot = async (
  queryClient: QueryClient,
  accountId: string,
  userId: string,
  size: string = "420x420",
  options?: {
    force?: boolean;
  },
): Promise<void> => {
  const uid = Number.parseInt(userId, 10);
  if (!Number.isFinite(uid)) return;
  const force = options?.force ?? false;
  const now = Date.now();
  const minIntervalMs = 60 * 1000;
  const last = headshotLastRefreshAt.get(uid) ?? 0;
  if (!force && now - last < minIntervalMs) return;
  if (headshotRefreshInFlight.has(uid)) return;
  headshotRefreshInFlight.add(uid);
  try {
    const map = await api.getBatchUserAvatars([uid], size);
    const url = map[uid];
    if (!url) return;
    queryClient.setQueryData(
      queryKeys.accounts.list(),
      (prev: Account[] | undefined) => {
        if (!prev) return prev;
        let changed = false;
        const next = prev.map((acc) => {
          if (acc.id !== accountId) return acc;
          if (acc.avatarUrl === url) return acc;
          changed = true;
          return { ...acc, avatarUrl: url };
        });
        return changed ? next : prev;
      },
    );
    headshotLastRefreshAt.set(uid, now);
    queryClient.invalidateQueries({ queryKey: ["userAvatar", uid] });
    queryClient.invalidateQueries({
      queryKey: queryKeys.thumbnails.userAvatars([uid], size),
    });
  } catch {
  } finally {
    headshotRefreshInFlight.delete(uid);
  }
};
interface AvatarAsset {
  id: number;
  name: string;
  assetType: {
    id: number;
    name: string;
  };
  currentVersionId?: number;
  meta?: {
    order?: number;
    puffiness?: number;
    version?: number;
  };
}
interface InventoryItem {
  id: number;
  name: string;
  type: string;
  imageUrl: string;
}
interface AvatarState {
  assets: AvatarAsset[];
  bodyColors: Record<string, any> | null;
  scales: Record<string, any> | null;
  playerAvatarType: string | null;
}
export function useCurrentAvatar(account: Account | null) {
  const cookie = account?.cookie;
  const userId = account?.userId ? parseInt(account.userId) : undefined;
  const accountId = account?.id || "";
  return useQuery({
    queryKey: queryKeys.avatar.current(accountId),
    queryFn: async (): Promise<AvatarState> => {
      const avatarData = await api.getCurrentAvatar(cookie!, userId);
      return {
        assets: avatarData.assets.map((asset: any) => ({
          id: asset.id,
          name: asset.name,
          assetType: asset.assetType,
          currentVersionId: asset.currentVersionId,
          meta: asset.meta,
        })),
        bodyColors: avatarData.bodyColors as Record<string, any> | null,
        scales: avatarData.scales as Record<string, any> | null,
        playerAvatarType: avatarData.playerAvatarType as string | null,
      };
    },
    enabled: !!cookie && !!userId,
    staleTime: 30 * 1000,
  });
}
export function useInventory(
  account: Account | null,
  assetTypeIds: number[],
  options?: {
    enabled?: boolean;
  },
) {
  const cookie = account?.cookie;
  const userId = account?.userId ? parseInt(account.userId) : undefined;
  const accountId = account?.id || "";
  const primaryAssetTypeId = assetTypeIds[0] || 0;
  return useQuery({
    queryKey: queryKeys.avatar.inventory(accountId, primaryAssetTypeId),
    queryFn: async (): Promise<InventoryItem[]> => {
      if (!cookie || !userId) return [];
      const assetTypes = mapAssetTypeIds(assetTypeIds);
      if (assetTypes.length === 0) return [];
      // Category inventories can exceed one API page (100 items). Walk a
      // bounded number of pages so avatars are not silently truncated.
      const collected: any[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const result = await api.getInventoryV2(
          cookie,
          userId,
          assetTypes,
          cursor,
          100,
          "Desc",
        );
        if (!result.data || result.data.length === 0) break;
        collected.push(...result.data);
        cursor = result.nextPageCursor ?? undefined;
        if (!cursor) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (collected.length === 0) return [];
      const assetIds = collected.map((item: any) => item.assetId);
      let thumbMap = new Map<number, string>();
      try {
        const thumbResponse = await api.getBatchThumbnails(assetIds);
        thumbMap = new Map(
          thumbResponse.data.map((t: any) => [t.targetId, t.imageUrl]),
        );
      } catch (error) {
        console.error("[useInventory] Failed to fetch thumbnails:", error);
      }
      return collected.map((asset: any) => ({
        id: asset.assetId,
        name: asset.name || asset.assetName || asset.Name || "Unknown Item",
        type:
          typeof asset.assetType === "number"
            ? (ASSET_TYPE_MAP[asset.assetType] ?? "Unknown")
            : (asset.assetType?.name ?? asset.assetType ?? "Unknown"),
        imageUrl: (thumbMap.get(asset.assetId) as string) || "",
      }));
    },
    enabled:
      !!cookie &&
      !!userId &&
      assetTypeIds.length > 0 &&
      (options?.enabled ?? true),
    staleTime: 60 * 1000,
  });
}
export function useUserOutfits(account: Account | null, isEditable: boolean) {
  const cookie = account?.cookie;
  const userId = account?.userId ? parseInt(account.userId) : undefined;
  const accountId = account?.id || "";
  return useQuery({
    queryKey: queryKeys.avatar.outfits(accountId, isEditable),
    queryFn: async (): Promise<InventoryItem[]> => {
      if (!cookie || !userId) return [];
      const response = await api.getUserOutfits(cookie, userId, isEditable, 1);
      if (!response.data || response.data.length === 0) return [];
      const outfits = response.data;
      const outfitIds = outfits.map((o: any) => o.id);
      let thumbMap = new Map<number, string>();
      try {
        const thumbResponse = await api.getBatchThumbnails(outfitIds, "Outfit");
        thumbMap = new Map(
          thumbResponse.data.map((t: any) => [t.targetId, t.imageUrl]),
        );
      } catch (error) {
        console.error("[useUserOutfits] Failed to fetch thumbnails:", error);
      }
      return outfits.map((o: any) => ({
        id: o.id,
        name: o.name,
        type: isEditable ? "Creation" : "Purchased",
        imageUrl: thumbMap.get(o.id) || "",
      }));
    },
    enabled: !!cookie && !!userId,
    staleTime: 60 * 1000,
  });
}
export function useFavoriteItems() {
  return useQuery({
    queryKey: queryKeys.avatar.favorites(),
    queryFn: async (): Promise<InventoryItem[]> => {
      const favs = await api.getFavoriteItems();
      if (favs.length === 0) return [];
      const assetIds = favs.map((f: any) => f.id);
      let thumbMap = new Map<number, string>();
      try {
        const thumbResponse = await api.getBatchThumbnails(assetIds);
        thumbMap = new Map(
          thumbResponse.data.map((t: any) => [t.targetId, t.imageUrl]),
        );
      } catch (error) {
        console.error("[useFavoriteItems] Failed to fetch thumbnails:", error);
      }
      return favs.map((f: any) => ({
        id: f.id,
        name: f.name,
        type: f.type,
        imageUrl: thumbMap.get(f.id) || f.imageUrl || "",
      }));
    },
    staleTime: 60 * 1000,
  });
}
export function useAddFavoriteItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (item: { id: number; name: string; type: string }) =>
      api.addFavoriteItem(item),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.avatar.favorites() });
    },
  });
}
export function useRemoveFavoriteItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemId: number) => api.removeFavoriteItem(itemId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.avatar.favorites() });
    },
  });
}
export function useSetWearingAssets(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const accountId = account?.id || "";
  const userId = account?.userId || "";
  return useMutation({
    mutationFn: (assets: AvatarAsset[]) => {
      if (!cookie) throw new Error("No cookie available");
      return api.setWearingAssets(cookie, assets);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.current(accountId),
      });
      if (userId) {
        queryClient.resetQueries({ queryKey: avatar3DKeys.manifest(userId) });
        void refreshAccountAvatarHeadshot(
          queryClient,
          accountId,
          userId,
          "420x420",
          {
            force: true,
          },
        );
      }
    },
  });
}
export function useWearOutfit(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const accountId = account?.id || "";
  const userId = account?.userId || "";
  return useMutation({
    mutationFn: (outfitId: number) => {
      if (!cookie) throw new Error("No cookie available");
      return api.wearOutfit(cookie, outfitId);
    },
    onSuccess: (result) => {
      if (result?.warnings?.length) {
        useSnackbarStore
          .getState()
          .showNotification(result.warnings.join("; "), "warning");
      }
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.current(accountId),
      });
      if (userId) {
        queryClient.resetQueries({ queryKey: avatar3DKeys.manifest(userId) });
        void refreshAccountAvatarHeadshot(
          queryClient,
          accountId,
          userId,
          "420x420",
          {
            force: true,
          },
        );
      }
    },
  });
}
export function useSetBodyColors(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const accountId = account?.id || "";
  const userId = account?.userId || "";
  return useMutation({
    mutationFn: (bodyColors: any) => {
      if (!cookie) throw new Error("No cookie available");
      return api.setBodyColors(cookie, bodyColors);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.current(accountId),
      });
      if (userId) {
        queryClient.resetQueries({ queryKey: avatar3DKeys.manifest(userId) });
        void refreshAccountAvatarHeadshot(
          queryClient,
          accountId,
          userId,
          "420x420",
          {
            force: true,
          },
        );
      }
    },
  });
}
export function useSetAvatarScales(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const accountId = account?.id || "";
  const userId = account?.userId || "";
  return useMutation({
    mutationFn: (scales: {
      height: number;
      width: number;
      head: number;
      proportion: number;
      bodyType: number;
    }) => {
      if (!cookie) throw new Error("No cookie available");
      return api.setAvatarScales(cookie, scales);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.current(accountId),
      });
      if (userId) {
        queryClient.resetQueries({ queryKey: avatar3DKeys.manifest(userId) });
        void refreshAccountAvatarHeadshot(
          queryClient,
          accountId,
          userId,
          "420x420",
          {
            force: true,
          },
        );
      }
    },
  });
}
export function useSetPlayerAvatarType(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const accountId = account?.id || "";
  const userId = account?.userId || "";
  return useMutation({
    mutationFn: (avatarType: "R6" | "R15") => {
      if (!cookie) throw new Error("No cookie available");
      return api.setPlayerAvatarType(cookie, avatarType);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.current(accountId),
      });
      if (userId) {
        queryClient.resetQueries({ queryKey: avatar3DKeys.manifest(userId) });
        void refreshAccountAvatarHeadshot(
          queryClient,
          accountId,
          userId,
          "420x420",
          {
            force: true,
          },
        );
      }
    },
  });
}
export function useUpdateOutfit(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const accountId = account?.id || "";
  return useMutation({
    mutationFn: ({ outfitId, details }: { outfitId: number; details: any }) => {
      if (!cookie) throw new Error("No cookie available");
      return api.updateOutfit(cookie, outfitId, details);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.outfits(accountId, true),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.outfits(accountId, false),
      });
    },
  });
}
export function useDeleteOutfit(account: Account | null) {
  const queryClient = useQueryClient();
  const cookie = account?.cookie;
  const accountId = account?.id || "";
  return useMutation({
    mutationFn: (outfitId: number) => {
      if (!cookie) throw new Error("No cookie available");
      return api.deleteOutfit(cookie, outfitId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.outfits(accountId, true),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.avatar.outfits(accountId, false),
      });
    },
  });
}
