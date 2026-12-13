import { parseEmbeddedData } from "@renderer/api/embeddedData";
import type { OperationMap } from "@renderer/api/operation";
import { nativeFetch } from "@renderer/api/transport";
import { outfitDetailsSchema } from "@shared/ipc-schemas/avatar";
import { z } from "zod";
import { RobloxAuthService } from "../auth/RobloxAuthService";
import { RobloxAssetService } from "./AssetService";
import { RobloxAvatarService } from "./AvatarService";
import { RobloxInventoryService } from "./InventoryService";
import { RobloxThumbnailService } from "./ThumbnailService";
const assetObjectSchema = z.object({
  id: z.number(),
  name: z.string(),
  assetType: z.object({
    id: z.number(),
    name: z.string(),
  }),
  currentVersionId: z.number().optional(),
  meta: z
    .object({
      order: z.number().optional(),
      puffiness: z.number().optional(),
      version: z.number().optional(),
    })
    .optional(),
});
const avatarScalesSchema = z.object({
  height: z.number(),
  width: z.number(),
  head: z.number(),
  proportion: z.number(),
  bodyType: z.number(),
});
export const avatarOperations = {
  get_avatar_3d_manifest: {
    schema: z.tuple([z.string(), z.union([z.number(), z.string()])]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxThumbnailService.getAvatar3DManifest(cookie, userId);
    },
  },
  get_asset_3d_manifest: {
    schema: z.tuple([z.string(), z.union([z.number(), z.string()])]),
    execute: async (cookieRaw, assetId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxThumbnailService.getAsset3DManifest(cookie, assetId);
    },
  },
  get_inventory: {
    schema: z.tuple([
      z.string(),
      z.number(),
      z.number(),
      z.string().optional(),
    ]),
    execute: async (cookieRaw, userId, assetTypeId, cursor) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getInventory(
        cookie,
        userId,
        assetTypeId,
        cursor,
      );
    },
  },
  get_inventory_v2: {
    schema: z.tuple([
      z.string(),
      z.number(),
      z.array(z.string()),
      z.string().optional(),
      z.number().optional(),
      z.enum(["Asc", "Desc"]).optional(),
    ]),
    execute: async (
      cookieRaw,
      userId,
      assetTypes,
      cursor,
      limit,
      sortOrder,
    ) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxInventoryService.getInventoryV2(
        cookie,
        userId,
        assetTypes,
        cursor,
        limit || 100,
        sortOrder || "Desc",
      );
    },
  },
  get_asset_hierarchy: {
    schema: z.tuple([z.number()]),
    execute: async (assetId) => {
      return RobloxAssetService.getAssetHierarchy(assetId);
    },
  },
  get_current_avatar: {
    schema: z.tuple([z.string(), z.number().optional()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getCurrentAvatar(cookie, userId);
    },
  },
  set_wearing_assets: {
    schema: z.tuple([z.string(), z.array(assetObjectSchema)]),
    execute: async (cookieRaw, assets) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.setWearingAssets(cookie, assets);
    },
  },
  set_body_colors: {
    schema: z.tuple([z.string(), z.any()]),
    execute: async (cookieRaw, bodyColors) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.setBodyColors(cookie, bodyColors);
    },
  },
  set_avatar_scales: {
    schema: z.tuple([z.string(), avatarScalesSchema]),
    execute: async (cookieRaw, scales) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.setAvatarScales(cookie, scales);
    },
  },
  set_player_avatar_type: {
    schema: z.tuple([z.string(), z.enum(["R6", "R15"])]),
    execute: async (cookieRaw, playerAvatarType) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.setPlayerAvatarType(cookie, playerAvatarType);
    },
  },
  get_batch_thumbnails: {
    schema: z.tuple([
      z.array(z.number()),
      z.enum(["Asset", "Outfit", "BadgeIcon", "GroupIcon"]).optional(),
    ]),
    execute: async (targetIds, type) => {
      return RobloxAvatarService.getBatchThumbnails(
        targetIds,
        undefined,
        undefined,
        type,
      );
    },
  },
  get_user_outfits: {
    schema: z.tuple([z.string(), z.number(), z.boolean(), z.number()]),
    execute: async (cookieRaw, userId, isEditable, page) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getOutfits(cookie, userId, isEditable, page);
    },
  },
  wear_outfit: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, outfitId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.wearOutfit(cookie, outfitId);
    },
  },
  update_outfit: {
    schema: z.tuple([
      z.string(),
      z.number(),
      outfitDetailsSchema.partial().passthrough(),
    ]),
    execute: async (cookieRaw, outfitId, details) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.updateOutfit(cookie, outfitId, details);
    },
  },
  get_outfit_details: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, outfitId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getOutfitDetails(cookie, outfitId);
    },
  },
  get_asset_details: {
    schema: z.tuple([
      z.string().optional(),
      z.number(),
      z.enum(["Asset", "Bundle"]).optional(),
    ]),
    execute: async (cookieRaw, assetId, itemType) => {
      const cookie = cookieRaw
        ? RobloxAuthService.extractCookie(cookieRaw)
        : undefined;
      return RobloxAvatarService.getAssetDetails(cookie, assetId, itemType);
    },
  },
  get_batch_asset_details: {
    schema: z.tuple([
      z.string(),
      z.array(z.number()),
      z.enum(["Asset", "Bundle"]).optional(),
    ]),
    execute: async (cookieRaw, assetIds, itemType) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getBatchAssetDetails(
        cookie,
        assetIds,
        itemType || "Asset",
      );
    },
  },
  get_asset_recommendations: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, assetId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getAssetRecommendations(cookie, assetId);
    },
  },
  get_asset_resellers: {
    schema: z.tuple([z.string(), z.number().optional(), z.string().optional()]),
    execute: async (collectibleItemId, limit, cursor) => {
      return RobloxAvatarService.getAssetResellers(
        collectibleItemId,
        limit || 100,
        cursor,
      );
    },
  },
  get_asset_owners: {
    schema: z.tuple([
      z.string(),
      z.number(),
      z.number().optional(),
      z.enum(["Asc", "Desc"]).optional(),
      z.string().optional(),
    ]),
    execute: async (cookieRaw, assetId, limit, sortOrder, cursor) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getAssetOwners(
        cookie,
        assetId,
        limit || 100,
        sortOrder || "Asc",
        cursor,
      );
    },
  },
  purchase_limited_item: {
    schema: z.tuple([
      z.string(),
      z.string(),
      z.number(),
      z.number(),
      z.string(),
    ]),
    execute: async (
      cookieRaw,
      collectibleItemInstanceId,
      expectedPrice,
      sellerId,
      collectibleProductId,
    ) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.purchaseLimitedItem(
        cookie,
        collectibleItemInstanceId,
        expectedPrice,
        sellerId,
        collectibleProductId,
      );
    },
  },
  purchase_catalog_item: {
    schema: z.tuple([
      z.string(),
      z.string(),
      z.number(),
      z.number(),
      z.string().optional(),
      z.string().optional(),
      z.string().optional(),
    ]),
    execute: async (
      cookieRaw,
      collectibleItemId,
      expectedPrice,
      expectedSellerId,
      collectibleProductId,
      expectedPurchaserId,
      idempotencyKey,
    ) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.purchaseCatalogItem(
        cookie,
        collectibleItemId,
        expectedPrice,
        expectedSellerId,
        collectibleProductId,
        expectedPurchaserId,
        idempotencyKey,
      );
    },
  },
  delete_outfit: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, outfitId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.deleteOutfit(cookie, outfitId);
    },
  },
  get_collectibles: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.getCollectibles(cookie, userId);
    },
  },
  render_avatar_preview: {
    schema: z.tuple([z.string(), z.number(), z.number()]),
    execute: async (cookieRaw, userId, assetId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxAvatarService.renderAvatarWithAsset(cookie, userId, assetId);
    },
  },
  get_resale_data: {
    schema: z.tuple([z.number()]),
    execute: async (assetId) => {
      return RobloxAvatarService.getResaleData(assetId);
    },
  },
  check_asset_ownership: {
    schema: z.tuple([
      z.string(),
      z.union([z.number(), z.string()]),
      z.number(),
      z.string().optional(),
    ]),
    execute: async (cookieRaw, userIdRaw, assetId, itemType) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const userId =
        typeof userIdRaw === "string" ? parseInt(userIdRaw, 10) : userIdRaw;
      return RobloxInventoryService.checkAssetOwnership(
        cookie,
        userId,
        assetId,
        itemType,
      );
    },
  },
  get_rolimons_item_details: {
    schema: z.tuple([]),
    execute: async () => {
      const response = await nativeFetch(
        "https://api.rolimons.com/items/v2/itemdetails",
        {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
        },
      );
      if (response.status === 429) {
        throw new Error(
          "Rate limited by Rolimons API. Please try again later.",
        );
      }
      if (!response.ok) {
        throw new Error(`Failed to fetch Rolimons data: ${response.status}`);
      }
      const data = await response.json();
      if (!data.success) {
        throw new Error("Rolimons API returned unsuccessful response");
      }
      return data;
    },
  },
  get_rolimons_player: {
    schema: z.tuple([z.number()]),
    execute: async (userId) => {
      const response = await nativeFetch(
        `https://api.rolimons.com/players/v1/playerinfo/${userId}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
        },
      );
      if (response.status === 429) {
        throw new Error(
          "Rate limited by Rolimons API. Please try again later.",
        );
      }
      if (!response.ok) {
        throw new Error(
          `Failed to fetch Rolimons player data: ${response.status}`,
        );
      }
      const data = await response.json();
      return data;
    },
  },
  get_rolimons_item_page: {
    schema: z.tuple([z.number()]),
    execute: async (itemId) => {
      const response = await nativeFetch(
        `https://www.rolimons.com/item/${itemId}`,
        {
          method: "GET",
          headers: {
            Accept: "text/html",
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          },
        },
      );
      if (response.status === 429) {
        throw new Error("Rate limited by Rolimons. Please try again later.");
      }
      if (!response.ok) {
        throw new Error(
          `Failed to fetch Rolimons item page: ${response.status}`,
        );
      }
      const html = await response.text();
      const extractJsVar = (varName: string) =>
        parseEmbeddedData(html, varName);
      const itemDetails = extractJsVar("item_details_data");
      const historyData = extractJsVar("history_data");
      const salesData = extractJsVar("sales_data");
      const ownershipData = extractJsVar("ownership_data");
      const hoardsData = extractJsVar("hoards_data");
      const valueChanges = extractJsVar("value_changes");
      return {
        itemDetails,
        historyData,
        salesData,
        ownershipData,
        hoardsData,
        valueChanges,
      };
    },
  },
  search_catalog: {
    schema: z.tuple([z.string(), z.number().optional(), z.string().optional()]),
    execute: async (keyword, limit, creatorName) => {
      return RobloxAvatarService.searchCatalog(
        keyword,
        limit || 30,
        creatorName,
      );
    },
  },
} satisfies OperationMap;
