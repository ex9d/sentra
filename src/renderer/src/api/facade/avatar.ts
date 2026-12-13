import * as S from "@shared/ipc-schemas";
import { z } from "zod";
import { callApi } from "../call";
export const avatarApi = {
  getAvatarUrl: (userId: string) =>
    callApi("get_avatar_url", z.string(), userId),
  getBatchUserAvatars: (userIds: number[], size?: string, cookie?: string) =>
    callApi(
      "get_batch_user_avatars",
      z.record(z.string(), z.string().nullable()),
      userIds,
      size,
      cookie,
    ),
  getCurrentAvatar: (cookie: string, userId?: number) =>
    callApi("get_current_avatar", S.avatarStateSchema, cookie, userId),
  setWearingAssets: (
    cookie: string,
    assets: Array<{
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
    }>,
  ) =>
    callApi("set_wearing_assets", S.wearingAssetsResultSchema, cookie, assets),
  setBodyColors: (cookie: string, bodyColors: unknown) =>
    callApi("set_body_colors", S.successResponseSchema, cookie, bodyColors),
  setAvatarScales: (
    cookie: string,
    scales: {
      height: number;
      width: number;
      head: number;
      proportion: number;
      bodyType: number;
    },
  ) => callApi("set_avatar_scales", S.successResponseSchema, cookie, scales),
  setPlayerAvatarType: (cookie: string, playerAvatarType: "R6" | "R15") =>
    callApi(
      "set_player_avatar_type",
      S.successResponseSchema,
      cookie,
      playerAvatarType,
    ),
  renderAvatarPreview: (cookie: string, userId: number, assetId: number) =>
    callApi(
      "render_avatar_preview",
      z.object({
        imageUrl: z.string(),
        renderType: z.enum(["2d", "3d"]).optional(),
      }),
      cookie,
      userId,
      assetId,
    ),
  getBatchThumbnails: (
    targetIds: number[],
    type?: "Asset" | "Outfit" | "BadgeIcon",
  ) => callApi("get_batch_thumbnails", S.thumbnailBatchSchema, targetIds, type),
  getUserOutfits: (
    cookie: string,
    userId: number,
    isEditable: boolean,
    page: number,
  ) =>
    callApi(
      "get_user_outfits",
      S.userOutfitCollectionSchema,
      cookie,
      userId,
      isEditable,
      page,
    ),
  wearOutfit: (cookie: string, outfitId: number) =>
    callApi(
      "wear_outfit",
      S.successResponseSchema.extend({
        warnings: z.array(z.string()).optional(),
      }),
      cookie,
      outfitId,
    ),
  updateOutfit: (cookie: string, outfitId: number, details: unknown) =>
    callApi(
      "update_outfit",
      S.updateOutfitResultSchema,
      cookie,
      outfitId,
      details,
    ),
  getOutfitDetails: (cookie: string, outfitId: number) =>
    callApi("get_outfit_details", S.outfitDetailsSchema, cookie, outfitId),
  deleteOutfit: (cookie: string, outfitId: number) =>
    callApi("delete_outfit", S.successResponseSchema, cookie, outfitId),
  getAvatar3DManifest: (cookie: string, userId: number | string) =>
    callApi(
      "get_avatar_3d_manifest",
      z.object({ imageUrl: z.string(), state: z.string().optional() }),
      cookie,
      userId,
    ),
  getAsset3DManifest: (cookie: string, assetId: number | string) =>
    callApi(
      "get_asset_3d_manifest",
      z.object({ imageUrl: z.string(), state: z.string().optional() }),
      cookie,
      assetId,
    ),
  downloadAsset3D: (
    assetId: number,
    type: "obj" | "texture",
    assetName: string,
  ) =>
    callApi(
      "download_asset_3d",
      S.downloadResultSchema,
      assetId,
      type,
      assetName,
    ),
};
export const inventoryApi = {
  getInventory: (
    cookie: string,
    userId: number,
    assetTypeId: number,
    cursor?: string,
  ) =>
    callApi(
      "get_inventory",
      S.inventoryPageSchema,
      cookie,
      userId,
      assetTypeId,
      cursor,
    ),
  getInventoryV2: (
    cookie: string,
    userId: number,
    assetTypes: string[],
    cursor?: string,
    limit?: number,
    sortOrder?: "Asc" | "Desc",
  ) =>
    callApi(
      "get_inventory_v2",
      S.inventoryPageSchema,
      cookie,
      userId,
      assetTypes,
      cursor,
      limit,
      sortOrder,
    ),
  getCollectibles: (cookie: string, userId: number) =>
    callApi("get_collectibles", z.any(), cookie, userId),
};
export const catalogApi = {
  getAssetContent: (url: string) =>
    callApi("get_asset_content", z.string(), url),
  getAssetDetails: (
    cookie: string | undefined,
    assetId: number,
    itemType?: S.MarketplaceItemType,
  ) =>
    callApi(
      "get_asset_details",
      S.assetDetailsSchema,
      cookie,
      assetId,
      itemType,
    ),
  getBatchAssetDetails: (
    cookie: string,
    assetIds: number[],
    itemType?: "Asset" | "Bundle",
  ) =>
    callApi(
      "get_batch_asset_details",
      z.array(S.catalogItemDetailSchema),
      cookie,
      assetIds,
      itemType,
    ),
  getAssetRecommendations: (cookie: string, assetId: number) =>
    callApi(
      "get_asset_recommendations",
      S.recommendationsSchema,
      cookie,
      assetId,
    ),
  getAssetResellers: (
    collectibleItemId: string,
    limit?: number,
    cursor?: string,
  ) =>
    callApi(
      "get_asset_resellers",
      S.resellersResponseSchema,
      collectibleItemId,
      limit,
      cursor,
    ),
  getAssetOwners: (
    cookie: string,
    assetId: number,
    limit?: number,
    sortOrder?: "Asc" | "Desc",
    cursor?: string,
  ) =>
    callApi(
      "get_asset_owners",
      S.assetOwnersResponseSchema,
      cookie,
      assetId,
      limit,
      sortOrder,
      cursor,
    ),
  getResaleData: (assetId: number) =>
    callApi("get_resale_data", S.resaleDataSchema, assetId),
  checkAssetOwnership: (
    cookie: string,
    userId: number,
    assetId: number,
    itemType?: string,
  ) =>
    callApi(
      "check_asset_ownership",
      z.boolean(),
      cookie,
      userId,
      assetId,
      itemType,
    ),
  purchaseLimitedItem: (
    cookie: string,
    collectibleItemInstanceId: string,
    expectedPrice: number,
    sellerId: number,
    collectibleProductId: string,
  ) =>
    callApi(
      "purchase_limited_item",
      S.purchaseLimitedResultSchema,
      cookie,
      collectibleItemInstanceId,
      expectedPrice,
      sellerId,
      collectibleProductId,
    ),
  purchaseCatalogItem: (
    cookie: string,
    collectibleItemId: string,
    expectedPrice: number,
    expectedSellerId: number,
    collectibleProductId?: string,
    expectedPurchaserId?: string,
    idempotencyKey?: string,
  ) =>
    callApi(
      "purchase_catalog_item",
      S.purchaseCatalogResultSchema,
      cookie,
      collectibleItemId,
      expectedPrice,
      expectedSellerId,
      collectibleProductId,
      expectedPurchaserId,
      idempotencyKey,
    ),
  getAssetHierarchy: (assetId: number) =>
    callApi("get_asset_hierarchy", z.any(), assetId),
  searchCatalog: (keyword: string, limit?: number, creatorName?: string) =>
    callApi(
      "search_catalog",
      S.catalogSearchResponseSchema,
      keyword,
      limit,
      creatorName,
    ),
  getCatalogNavigation: () =>
    callApi("get_catalog_navigation", z.array(S.catalogCategorySchema)),
  searchCatalogItems: (params: {
    keyword?: string;
    taxonomy?: string;
    subcategory?: string;
    sortType?: number;
    sortAggregation?: number;
    salesTypeFilter?: number;
    minPrice?: number;
    maxPrice?: number;
    creatorName?: string;
    creatorType?: string;
    limit?: number;
    cursor?: string;
    includeNotForSale?: boolean;
    cookie?: string;
  }) =>
    callApi("search_catalog_items", S.catalogItemsSearchResponseSchema, params),
  getCatalogSearchSuggestions: (prefix: string, limit?: number) =>
    callApi(
      "get_catalog_search_suggestions",
      z.array(z.string()),
      prefix,
      limit,
    ),
  getCatalogThumbnails: (
    items: Array<{
      id: number;
      itemType: string;
    }>,
  ) =>
    callApi("get_catalog_thumbnails", z.record(z.string(), z.string()), items),
  downloadCatalogTemplate: (
    assetId: number,
    assetName: string,
    cookie?: string,
  ) =>
    callApi(
      "download_catalog_template",
      S.templateDownloadResultSchema,
      assetId,
      assetName,
      cookie,
    ),
};
export const catalogDatabaseApi = {
  getAllCatalogItems: () =>
    callApi("get_all_catalog_items", z.array(S.catalogDbSearchResultSchema)),
  searchCatalogDb: (query: string, limit?: number) =>
    callApi(
      "search_catalog_db",
      z.array(S.catalogDbSearchResultSchema),
      query,
      limit,
    ),
  getCatalogItemById: (assetId: number) =>
    callApi(
      "get_catalog_item_by_id",
      S.catalogDbItemSchema.nullable(),
      assetId,
    ),
  getSalesData: (assetId: number) =>
    callApi("get_sales_data", S.salesDataSchema.nullable(), assetId),
  getBatchSalesData: (assetIds: number[]) =>
    callApi("get_batch_sales_data", z.record(z.string(), z.number()), assetIds),
  getCatalogItemCount: () => callApi("get_catalog_item_count", z.number()),
  getCatalogDbStatus: () =>
    callApi("get_catalog_db_status", S.catalogDbStatusSchema),
  downloadCatalogDb: () =>
    callApi("download_catalog_db", S.catalogDbDownloadResultSchema),
};
