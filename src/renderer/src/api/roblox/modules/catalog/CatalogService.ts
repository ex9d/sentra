import { downloadTemplate } from "@renderer/api/downloads";
import { NativeError } from "@renderer/api/native";
import { request, RequestError } from "@renderer/api/transport";
import { z } from "zod";
const catalogSubcategorySchema = z.object({
  subcategory: z.string().nullable(),
  taxonomy: z.string(),
  assetTypeIds: z.array(z.number()),
  bundleTypeIds: z.array(z.number()),
  subcategoryId: z.number().nullable(),
  name: z.string(),
  shortName: z.string().nullable().optional(),
});
const catalogCategorySchema = z.object({
  category: z.string().nullable(),
  taxonomy: z.string().nullable().optional(),
  assetTypeIds: z.array(z.number()),
  bundleTypeIds: z.array(z.number()),
  categoryId: z.number().nullable(),
  name: z.string(),
  orderIndex: z.number().optional(),
  subcategories: z.array(catalogSubcategorySchema),
  isSearchable: z.boolean().optional(),
});
const catalogNavigationMenuSchema = z.object({
  categories: z.array(catalogCategorySchema),
});
const catalogSearchItemSchema = z.object({
  id: z.number(),
  itemType: z.string(),
  assetType: z.number().optional(),
  bundleType: z.number().optional(),
  name: z.string(),
  description: z.string().nullable().optional(),
  creatorName: z.string().optional(),
  creatorTargetId: z.number().optional(),
  creatorType: z.string().optional(),
  creatorHasVerifiedBadge: z.boolean().optional(),
  price: z.number().nullable().optional(),
  lowestPrice: z.number().nullable().optional(),
  lowestResalePrice: z.number().nullable().optional(),
  priceStatus: z.string().optional(),
  favoriteCount: z.number().optional(),
  collectibleItemId: z.string().nullable().optional(),
  totalQuantity: z.number().nullable().optional(),
  hasResellers: z.boolean().optional(),
  offSaleDeadline: z.string().nullable().optional(),
  saleLocationType: z.string().optional(),
  itemStatus: z.array(z.string()).optional(),
  itemRestrictions: z.array(z.string()).optional(),
  unitsAvailableForConsumption: z.number().optional(),
  productId: z.number().optional(),
  sales: z.number().optional(),
});
const catalogSearchResponseSchema = z.object({
  keyword: z.string().nullable().optional(),
  previousPageCursor: z.string().nullable().optional(),
  nextPageCursor: z.string().nullable().optional(),
  data: z.array(catalogSearchItemSchema),
});
const searchSuggestionSchema = z.object({
  Data: z.array(
    z.object({
      Query: z.string(),
      Score: z.number().optional(),
    }),
  ),
});
export type CatalogCategory = z.infer<typeof catalogCategorySchema>;
export type CatalogSubcategory = z.infer<typeof catalogSubcategorySchema>;
export type CatalogSearchItem = z.infer<typeof catalogSearchItemSchema>;
export type CatalogSearchResponse = z.infer<typeof catalogSearchResponseSchema>;
export enum CatalogSortType {
  Relevance = 0,
  MostFavorited = 1,
  Bestselling = 2,
  RecentlyPublished = 3,
  PriceHighToLow = 5,
  PriceLowToHigh = 4,
}
export enum CatalogSalesTypeFilter {
  All = 1,
  Limited = 2,
  TimedOptions = 4,
}
export interface CatalogSearchParams {
  keyword?: string;
  taxonomy?: string;
  subcategory?: string;
  sortType?: CatalogSortType;
  sortAggregation?: number;
  salesTypeFilter?: CatalogSalesTypeFilter;
  minPrice?: number;
  maxPrice?: number;
  creatorName?: string;
  creatorType?: string;
  limit?: number;
  cursor?: string;
  includeNotForSale?: boolean;
}
// Marketplace details are public, even if the selected saved session expired.
export async function requestCatalogRead<T>(
  schema: z.ZodType<T>,
  url: string,
  credential?: string,
  headers?: Record<string, string>,
): Promise<T> {
  const cookie = credential?.trim() || undefined;
  try {
    return await request(schema, { url, cookie, headers });
  } catch (error) {
    const rejectedSession =
      (error instanceof RequestError &&
        (error.statusCode === 401 || error.statusCode === 403)) ||
      (error instanceof NativeError && error.code === "AUTHENTICATION");
    if (!cookie || !rejectedSession) throw error;
    return request(schema, { url, cookie: undefined, headers });
  }
}

export class RobloxCatalogService {
  static async getNavigationMenu(): Promise<CatalogCategory[]> {
    const result = await request(catalogNavigationMenuSchema, {
      url: "https://catalog.roblox.com/v1/search/navigation-menu-items",
    });
    return result.categories;
  }
  static async getSearchSuggestions(
    prefix: string,
    limit: number = 10,
  ): Promise<string[]> {
    try {
      const queryParams = new URLSearchParams({
        prefix,
        limit: String(limit),
        lang: "en",
        q: prefix,
      });
      const url = `https://apis.roblox.com/autocomplete-avatar/v2/suggest?${queryParams.toString()}`;
      const result = await request(searchSuggestionSchema, {
        url,
        method: "GET",
      });
      return result.Data.map((item) => item.Query);
    } catch (error) {
      console.error(
        "[RobloxCatalogService] Failed to get search suggestions:",
        error,
      );
      return [];
    }
  }
  static async searchCatalog(
    params: CatalogSearchParams,
    cookie?: string,
  ): Promise<CatalogSearchResponse> {
    const allowedLimits = new Set([10, 28, 30, 60, 120]);
    const normalizedLimit =
      params.limit && allowedLimits.has(params.limit) ? params.limit : 120;
    const queryParams = new URLSearchParams();
    queryParams.set("limit", String(normalizedLimit));
    if (params.taxonomy) {
      queryParams.set("taxonomy", params.taxonomy);
    }
    if (params.subcategory) {
      queryParams.set("subcategory", params.subcategory);
    }
    if (params.keyword && params.keyword.trim()) {
      queryParams.set("keyword", params.keyword.trim());
    }
    if (params.sortType !== undefined) {
      queryParams.set("sortType", String(params.sortType));
    }
    if (params.sortAggregation !== undefined) {
      queryParams.set("sortAggregation", String(params.sortAggregation));
    }
    if (params.salesTypeFilter !== undefined) {
      queryParams.set("salesTypeFilter", String(params.salesTypeFilter));
    }
    if (params.minPrice !== undefined) {
      queryParams.set("minPrice", String(params.minPrice));
    }
    if (params.maxPrice !== undefined) {
      queryParams.set("maxPrice", String(params.maxPrice));
    }
    if (params.creatorName) {
      queryParams.set("creatorName", params.creatorName);
    }
    if (params.creatorType) {
      queryParams.set("creatorType", params.creatorType);
    }
    if (params.cursor) {
      queryParams.set("cursor", params.cursor);
    }
    if (params.includeNotForSale) {
      queryParams.set("includeNotForSale", "true");
    }
    const url = `https://catalog.roblox.com/v2/search/items/details?${queryParams.toString()}`;
    const browserHeaders = {
      Accept: "application/json, text/plain, */*",
    };
    return requestCatalogRead(
      catalogSearchResponseSchema,
      url,
      cookie,
      browserHeaders,
    );
  }
  static async getItemThumbnails(
    items: Array<{
      id: number;
      itemType: string;
    }>,
  ): Promise<Record<number, string>> {
    if (items.length === 0) return {};
    const assetIds = items
      .filter((i) => i.itemType === "Asset")
      .map((i) => i.id);
    const bundleIds = items
      .filter((i) => i.itemType === "Bundle")
      .map((i) => i.id);
    const thumbnails: Record<number, string> = {};
    if (assetIds.length > 0) {
      try {
        const assetChunks = this.chunk(assetIds, 100);
        for (const chunk of assetChunks) {
          const result = await request(
            z.object({
              data: z.array(
                z.object({
                  targetId: z.number(),
                  state: z.string(),
                  imageUrl: z.string().nullable(),
                }),
              ),
            }),
            {
              url: `https://thumbnails.roblox.com/v1/assets?assetIds=${chunk.join(",")}&size=150x150&format=Png&isCircular=false`,
            },
          );
          result.data.forEach((item) => {
            if (item.imageUrl) {
              thumbnails[item.targetId] = item.imageUrl;
            }
          });
        }
      } catch (error) {
        console.error(
          "[RobloxCatalogService] Failed to fetch asset thumbnails:",
          error,
        );
      }
    }
    if (bundleIds.length > 0) {
      try {
        const bundleChunks = this.chunk(bundleIds, 100);
        for (const chunk of bundleChunks) {
          const result = await request(
            z.object({
              data: z.array(
                z.object({
                  targetId: z.number(),
                  state: z.string(),
                  imageUrl: z.string().nullable(),
                }),
              ),
            }),
            {
              url: `https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=${chunk.join(",")}&size=150x150&format=Png&isCircular=false`,
            },
          );
          result.data.forEach((item) => {
            if (item.imageUrl) {
              thumbnails[item.targetId] = item.imageUrl;
            }
          });
        }
      } catch (error) {
        console.error(
          "[RobloxCatalogService] Failed to fetch bundle thumbnails:",
          error,
        );
      }
    }
    return thumbnails;
  }
  private static chunk<T>(array: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size));
    }
    return chunks;
  }
  static async downloadShirtPantsTemplate(
    assetId: number,
    assetName: string,
    cookie?: string,
  ) {
    return downloadTemplate(assetId, assetName, cookie);
  }
}
