import type { OperationMap } from "@renderer/api/operation";
import { z } from "zod";
import { CatalogSearchParams, RobloxCatalogService } from "./CatalogService";
export const catalogOperations = {
  get_catalog_navigation: {
    schema: z.tuple([]),
    execute: async () => {
      return RobloxCatalogService.getNavigationMenu();
    },
  },
  get_catalog_search_suggestions: {
    schema: z.tuple([z.string(), z.number().optional()]),
    execute: async (prefix, limit) => {
      return RobloxCatalogService.getSearchSuggestions(prefix, limit);
    },
  },
  search_catalog_items: {
    schema: z.tuple([
      z.object({
        keyword: z.string().optional(),
        taxonomy: z.string().optional(),
        subcategory: z.string().optional(),
        sortType: z.number().optional(),
        sortAggregation: z.number().optional(),
        salesTypeFilter: z.number().optional(),
        minPrice: z.number().optional(),
        maxPrice: z.number().optional(),
        creatorName: z.string().optional(),
        creatorType: z.string().optional(),
        limit: z.number().optional(),
        cursor: z.string().optional(),
        includeNotForSale: z.boolean().optional(),
        cookie: z.string().optional(),
      }),
    ]),
    execute: async (
      params: CatalogSearchParams & {
        cookie?: string;
      },
    ) => {
      const { cookie, ...searchParams } = params;
      return RobloxCatalogService.searchCatalog(searchParams, cookie);
    },
  },
  get_catalog_thumbnails: {
    schema: z.tuple([
      z.array(
        z.object({
          id: z.number(),
          itemType: z.string(),
        }),
      ),
    ]),
    execute: async (items) => {
      return RobloxCatalogService.getItemThumbnails(items);
    },
  },
  download_catalog_template: {
    schema: z.tuple([z.number(), z.string(), z.string().optional()]),
    execute: async (assetId, assetName, cookie) => {
      return RobloxCatalogService.downloadShirtPantsTemplate(
        assetId,
        assetName,
        cookie,
      );
    },
  },
} satisfies OperationMap;
