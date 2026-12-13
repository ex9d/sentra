export type {
  CatalogCategory,
  CatalogItemsSearchResponse,
  CatalogSubcategory,
} from "@shared/ipc-schemas/avatar";
export type { RolimonsItemPage as RolimonsItemPageData } from "@shared/ipc-schemas/rolimons";
export interface CatalogItemsSearchParams {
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
}
