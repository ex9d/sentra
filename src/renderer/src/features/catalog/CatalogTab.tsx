import { api } from "@renderer/api";
import type {
  CatalogItemsSearchParams,
  CatalogItemsSearchResponse,
} from "@renderer/api/types";
import { CatalogItemCard } from "@renderer/components/UI/display/CatalogItemCard";
import { SkeletonSquareCard } from "@renderer/components/UI/display/SkeletonCard";
import { TooltipProvider } from "@renderer/components/UI/display/Tooltip";
import { EmptyState } from "@renderer/components/UI/feedback/EmptyState";
import { SearchInput } from "@renderer/components/UI/inputs/SearchInput";
import CustomDropdown, {
  DropdownOption,
} from "@renderer/components/UI/menus/CustomDropdown";
import {
  useCatalogNavigation,
  useCatalogSearch,
  useCatalogSearchSuggestions,
  useCatalogThumbnails as useFetchCatalogThumbnails,
} from "@renderer/hooks/queries";
import { useClickOutside } from "@renderer/hooks/useClickOutside";
import {
  catalogThumbnailKey,
  useCatalogAppliedCreatorName,
  useCatalogAppliedMaxPrice,
  useCatalogAppliedMinPrice,
  useCatalogAppliedSearchQuery,
  useCatalogCreatorName,
  useCatalogMaxPrice,
  useCatalogMinPrice,
  useCatalogSalesTypeFilter,
  useCatalogSelectedCategory,
  useCatalogSelectedSubcategory,
  useCatalogSortType,
  useCatalogThumbnails,
  useCatalogUnavailableItems,
  useClearCatalogFilters,
  useSetCatalogAppliedCreatorName,
  useSetCatalogAppliedMaxPrice,
  useSetCatalogAppliedMinPrice,
  useSetCatalogAppliedSearchQuery,
  useSetCatalogCreatorName,
  useSetCatalogMaxPrice,
  useSetCatalogMinPrice,
  useSetCatalogSalesTypeFilter,
  useSetCatalogSelectedCategory,
  useSetCatalogSelectedSubcategory,
  useSetCatalogSortType,
  useSetCatalogUnavailableItems,
} from "@renderer/stores/useCatalogStore";
import { useSelectedIds } from "@renderer/stores/useSelectionStore";
import {
  useCatalogViewMode,
  useSetCatalogViewMode,
} from "@renderer/stores/useViewPreferencesStore";
import { AnimatePresence, motion } from "framer-motion";
import { Grid2X2, Grid3X3, Loader2, Package } from "lucide-react";
import {
  CSSProperties,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { VirtuosoGrid } from "react-virtuoso";
import { CatalogActiveFilters } from "./CatalogActiveFilters";
import { CatalogFilterSidebar } from "./CatalogFilterSidebar";
import CatalogItemContextMenu from "./CatalogItemContextMenu";
import { CatalogLoadError } from "./CatalogLoadError";
const SORT_OPTIONS: DropdownOption[] = [
  { value: "0", label: "Relevance" },
  { value: "1", label: "Most Favorited" },
  { value: "2", label: "Bestselling" },
  { value: "3", label: "Recently Published" },
  { value: "5", label: "Price (High to Low)" },
  { value: "4", label: "Price (Low to High)" },
];
interface CatalogSearchBarRef {
  clear: () => void;
  setValue: (value: string) => void;
}
interface CatalogSearchBarProps {
  initialQuery: string;
  onSearch: (query: string) => void;
  className?: string;
}
const CatalogSearchBar = forwardRef<CatalogSearchBarRef, CatalogSearchBarProps>(
  ({ initialQuery, onSearch, className }, ref) => {
    const [query, setQuery] = useState(initialQuery);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [debouncedQuery, setDebouncedQuery] = useState("");
    const containerRef = useRef<HTMLDivElement>(null);
    useClickOutside(containerRef, () => setShowSuggestions(false));
    useEffect(() => {
      const timer = setTimeout(() => {
        setDebouncedQuery(query);
      }, 150);
      return () => clearTimeout(timer);
    }, [query]);
    const { data: suggestions = [], isLoading } = useCatalogSearchSuggestions(
      showSuggestions ? debouncedQuery : "",
    );
    useImperativeHandle(ref, () => ({
      clear: () => {
        setQuery("");
        setShowSuggestions(false);
      },
      setValue: (value: string) => {
        setQuery(value);
      },
    }));
    const handleSearch = () => {
      onSearch(query);
      setShowSuggestions(false);
    };
    const handleClear = () => {
      setQuery("");
      onSearch("");
      setShowSuggestions(false);
    };
    return (
      <div className={`relative w-72 ${className || ""}`} ref={containerRef}>
        <SearchInput
          value={query}
          onChange={(value) => {
            setQuery(value);
            setShowSuggestions(true);
          }}
          placeholder="Search catalog"
          onFocus={() => setShowSuggestions(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              handleSearch();
            }
          }}
          onClear={handleClear}
        />

        <AnimatePresence>
          {showSuggestions &&
            debouncedQuery === query &&
            suggestions.length > 0 &&
            !isLoading && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                className="absolute top-full left-0 right-0 mt-2 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-[var(--menu-radius)] shadow-2xl z-popover overflow-hidden max-h-60 overflow-y-auto ring-1 ring-[var(--accent-color-ring)]"
              >
                {suggestions.map((suggestion, index) => (
                  <button
                    key={`${suggestion}-${index}`}
                    className="w-full text-left px-4 py-2 text-sm text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] transition-colors truncate"
                    onClick={() => {
                      setQuery(suggestion);
                      onSearch(suggestion);
                      setShowSuggestions(false);
                    }}
                  >
                    {suggestion}
                  </button>
                ))}
              </motion.div>
            )}
        </AnimatePresence>
      </div>
    );
  },
);
CatalogSearchBar.displayName = "CatalogSearchBar";
interface CatalogTabProps {
  onItemSelect?: (item: {
    id: number;
    itemType: string;
    name: string;
    imageUrl?: string;
  }) => void;
  onCreatorSelect?: (creatorId: number, creatorName?: string) => void;
  cookie?: string;
}
const CatalogTab = ({
  onItemSelect,
  onCreatorSelect,
  cookie,
}: CatalogTabProps) => {
  const viewMode = useCatalogViewMode();
  const setViewMode = useSetCatalogViewMode();
  const selectedIds = useSelectedIds();
  const isBulkMode = selectedIds.size >= 2;
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    assetId: number;
    assetName: string;
    assetType?: number;
  } | null>(null);
  const appliedSearchQuery = useCatalogAppliedSearchQuery();
  const setAppliedSearchQuery = useSetCatalogAppliedSearchQuery();
  const searchBarRef = useRef<CatalogSearchBarRef>(null);
  const selectedCategory = useCatalogSelectedCategory();
  const setSelectedCategory = useSetCatalogSelectedCategory();
  const selectedSubcategory = useCatalogSelectedSubcategory();
  const setSelectedSubcategory = useSetCatalogSelectedSubcategory();
  const sortType = useCatalogSortType();
  const setSortType = useSetCatalogSortType();
  const salesTypeFilter = useCatalogSalesTypeFilter();
  const setSalesTypeFilter = useSetCatalogSalesTypeFilter();
  const unavailableItems = useCatalogUnavailableItems();
  const setUnavailableItems = useSetCatalogUnavailableItems();
  const minPrice = useCatalogMinPrice();
  const setMinPrice = useSetCatalogMinPrice();
  const maxPrice = useCatalogMaxPrice();
  const setMaxPrice = useSetCatalogMaxPrice();
  const creatorName = useCatalogCreatorName();
  const setCreatorName = useSetCatalogCreatorName();
  const appliedMinPrice = useCatalogAppliedMinPrice();
  const setAppliedMinPrice = useSetCatalogAppliedMinPrice();
  const appliedMaxPrice = useCatalogAppliedMaxPrice();
  const setAppliedMaxPrice = useSetCatalogAppliedMaxPrice();
  const appliedCreatorName = useCatalogAppliedCreatorName();
  const setAppliedCreatorName = useSetCatalogAppliedCreatorName();
  const thumbnails = useCatalogThumbnails();
  const clearCatalogFilters = useClearCatalogFilters();
  const { data: categories = [] } = useCatalogNavigation();
  const searchParams: CatalogItemsSearchParams = useMemo(() => {
    const params: CatalogItemsSearchParams = {
      limit: 120,
      sortType: parseInt(sortType, 10),
      includeNotForSale: isBulkMode ? false : unavailableItems === "show",
    };
    const salesTypeFilterNum = parseInt(salesTypeFilter, 10);
    if (salesTypeFilterNum !== 1) {
      params.salesTypeFilter = salesTypeFilterNum;
    }
    if (appliedSearchQuery) {
      params.keyword = appliedSearchQuery;
    }
    if (selectedSubcategory) {
      params.taxonomy = selectedSubcategory.taxonomy;
    } else if (selectedCategory) {
      params.taxonomy = selectedCategory.taxonomy;
    }
    if (isBulkMode && !appliedCreatorName) {
      params.creatorName = "Roblox";
    } else if (appliedCreatorName) {
      params.creatorName = appliedCreatorName;
    }
    if (appliedMinPrice !== undefined) {
      params.minPrice = appliedMinPrice;
    }
    if (appliedMaxPrice !== undefined) {
      params.maxPrice = appliedMaxPrice;
    }
    if (cookie) {
      params.cookie = cookie;
    }
    return params;
  }, [
    appliedSearchQuery,
    selectedCategory,
    selectedSubcategory,
    sortType,
    salesTypeFilter,
    unavailableItems,
    appliedMinPrice,
    appliedMaxPrice,
    appliedCreatorName,
    cookie,
    isBulkMode,
  ]);
  const {
    data,
    error,
    refetch,
    isFetching,
    isLoading,
    isFetchingNextPage,
    isFetchNextPageError,
    hasNextPage,
    fetchNextPage,
  } = useCatalogSearch(searchParams);
  const items = useMemo(() => {
    if (!data?.pages) return [];
    const seen = new Set<string>();
    return (data.pages as CatalogItemsSearchResponse[])
      .flatMap((page) => page.data)
      .filter((item) => {
        const key = `${item.itemType}:${item.id}`;
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
  }, [data]);
  useFetchCatalogThumbnails(items);
  const handleApplyPriceFilter = useCallback(() => {
    setAppliedMinPrice(minPrice ? parseInt(minPrice, 10) : undefined);
    setAppliedMaxPrice(maxPrice ? parseInt(maxPrice, 10) : undefined);
  }, [minPrice, maxPrice, setAppliedMinPrice, setAppliedMaxPrice]);
  const handleApplyCreatorFilter = useCallback(
    (name: string) => {
      setAppliedCreatorName(name);
    },
    [setAppliedCreatorName],
  );
  const handleClearFilters = useCallback(() => {
    clearCatalogFilters();
    setAppliedSearchQuery("");
    searchBarRef.current?.clear();
  }, [clearCatalogFilters, setAppliedSearchQuery]);
  const hasActiveFilters = useMemo(() => {
    return (
      selectedCategory !== null ||
      sortType !== "0" ||
      salesTypeFilter !== "1" ||
      unavailableItems !== "hide" ||
      appliedMinPrice !== undefined ||
      appliedMaxPrice !== undefined ||
      appliedCreatorName !== ""
    );
  }, [
    selectedCategory,
    sortType,
    salesTypeFilter,
    unavailableItems,
    appliedMinPrice,
    appliedMaxPrice,
    appliedCreatorName,
  ]);
  const handleItemClick = useCallback(
    (item: (typeof items)[0]) => {
      if (onItemSelect) {
        onItemSelect({
          id: item.id,
          itemType: item.itemType,
          name: item.name,
          imageUrl: thumbnails[catalogThumbnailKey(item)],
        });
      }
    },
    [onItemSelect, thumbnails],
  );
  const handleContextMenu = useCallback(
    (
      e: React.MouseEvent,
      item: {
        id: number;
        name: string;
        assetType?: number;
      },
    ) => {
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        assetId: item.id,
        assetName: item.name,
        assetType: item.assetType,
      });
    },
    [],
  );
  const handleDownloadObj = useCallback(
    async (assetId: number, assetName: string) => {
      try {
        const result = await api.downloadAsset3D(assetId, "obj", assetName);
        if (!result?.success) console.error("Failed to download OBJ");
      } catch (err) {
        console.error("Failed to download OBJ:", err);
      }
    },
    [],
  );
  const handleDownloadTexture = useCallback(
    async (assetId: number, assetName: string) => {
      try {
        const result = await api.downloadAsset3D(assetId, "texture", assetName);
        if (!result?.success) console.error("Failed to download texture");
      } catch (err) {
        console.error("Failed to download texture:", err);
      }
    },
    [],
  );
  const handleCopyAssetId = useCallback(async (assetId: number) => {
    try {
      await navigator.clipboard.writeText(String(assetId));
    } catch (err) {
      console.error("Failed to copy asset ID:", err);
      const textArea = document.createElement("textarea");
      textArea.value = String(assetId);
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
    }
  }, []);
  const handleDownloadTemplate = async (assetId: number, assetName: string) => {
    try {
      const result = await api.downloadCatalogTemplate(
        assetId,
        assetName,
        cookie,
      );
      if (!result.success) {
        console.error("Failed to download template:", result.message);
      }
    } catch (err) {
      console.error("Failed to download template:", err);
    }
  };
  const gridStyle: CSSProperties = {
    gridTemplateColumns:
      viewMode === "compact"
        ? "repeat(auto-fill, minmax(140px, 1fr))"
        : "repeat(auto-fill, minmax(200px, 1fr))",
  };
  const gridClassName =
    viewMode === "compact"
      ? "grid gap-4 px-6 pb-6 grid-cols-[repeat(auto-fill,minmax(140px,1fr))]"
      : "grid gap-4 px-6 pb-6 grid-cols-[repeat(auto-fill,minmax(200px,1fr))]";
  return (
    <TooltipProvider>
      <div className="flex h-full bg-[var(--color-app-bg)]">
        <CatalogFilterSidebar
          categories={categories}
          selectedCategory={selectedCategory}
          selectedSubcategory={selectedSubcategory}
          onCategoryChange={setSelectedCategory}
          onSubcategoryChange={setSelectedSubcategory}
          minPrice={minPrice}
          maxPrice={maxPrice}
          onMinPriceChange={setMinPrice}
          onMaxPriceChange={setMaxPrice}
          onApplyPrice={handleApplyPriceFilter}
          salesType={salesTypeFilter}
          onSalesTypeChange={setSalesTypeFilter}
          unavailableItems={unavailableItems}
          onUnavailableItemsChange={setUnavailableItems}
          creatorName={creatorName}
          onCreatorNameChange={setCreatorName}
          onApplyCreator={handleApplyCreatorFilter}
          onClearAll={handleClearFilters}
          hasActiveFilters={hasActiveFilters}
        />

        <div className="flex-1 flex flex-col min-w-0">
          <div className="shrink-0 h-[72px] bg-[var(--color-surface-strong)] border-b border-[var(--color-border)] z-20 flex items-center justify-between px-6 gap-4">
            <div className="flex items-center gap-4 flex-1">
              <h1 className="text-xl font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                Catalog
                {isBulkMode && (
                  <span className="bg-blue-600/20 text-blue-400 text-xs px-2 py-1 rounded-md border border-blue-500/30 font-medium">
                    Bulk Mode
                  </span>
                )}
              </h1>

              <CustomDropdown
                options={SORT_OPTIONS}
                value={sortType}
                onChange={setSortType}
                placeholder="Sort By"
                className="w-44"
              />
            </div>

            <div className="flex items-center gap-3">
              <CatalogSearchBar
                ref={searchBarRef}
                initialQuery={appliedSearchQuery}
                onSearch={setAppliedSearchQuery}
              />

              <div className="h-6 w-[1px] bg-[var(--color-surface-hover)] mx-1" />

              <div className="flex bg-[var(--color-surface)] rounded-lg p-1 border border-[var(--color-border)]">
                <button
                  onClick={() => setViewMode("default")}
                  className={`p-1.5 rounded transition-all ${viewMode === "default" ? "bg-[var(--color-surface-hover)] text-[var(--color-text-primary)] shadow-sm" : "text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]"}`}
                  title="Default View"
                >
                  <Grid2X2 size={18} />
                </button>
                <button
                  onClick={() => setViewMode("compact")}
                  className={`p-1.5 rounded transition-all ${viewMode === "compact" ? "bg-[var(--color-surface-hover)] text-[var(--color-text-primary)] shadow-sm" : "text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]"}`}
                  title="Compact View"
                >
                  <Grid3X3 size={18} />
                </button>
              </div>
            </div>
          </div>

          <CatalogActiveFilters
            filters={{
              minPrice: appliedMinPrice,
              maxPrice: appliedMaxPrice,
              creatorName: appliedCreatorName,
              salesType: salesTypeFilter,
              unavailableItems: unavailableItems,
            }}
            onClearFilter={(key) => {
              if (key === "price") {
                setAppliedMinPrice(undefined);
                setAppliedMaxPrice(undefined);
                setMinPrice("");
                setMaxPrice("");
              } else if (key === "creator") {
                setAppliedCreatorName("");
                setCreatorName("");
              } else if (key === "salesType") {
                setSalesTypeFilter("1");
              } else if (key === "unavailable") {
                setUnavailableItems("hide");
              }
            }}
            onClearAll={handleClearFilters}
          />

          <div className="flex-1 overflow-y-auto scrollbar-thin bg-[var(--color-app-bg)]">
            <AnimatePresence mode="wait">
              {isLoading && items.length === 0 ? (
                <motion.div
                  key="loading"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="grid gap-4 px-6 pt-8 pb-6"
                  style={gridStyle}
                >
                  {Array.from({ length: 20 }).map((_, i) => (
                    <div
                      key={i}
                      className="bg-[var(--color-surface)]/50 border border-[var(--color-border)] rounded-xl overflow-hidden"
                    >
                      <SkeletonSquareCard showBorder={false} />
                      <div className="p-3 space-y-2">
                        <div className="h-4 bg-[var(--color-surface-hover)] rounded animate-pulse w-3/4" />
                        <div className="h-3 bg-[var(--color-surface-hover)] rounded animate-pulse w-1/2" />
                      </div>
                    </div>
                  ))}
                </motion.div>
              ) : error && items.length === 0 ? (
                <CatalogLoadError
                  error={error}
                  busy={isFetching}
                  onRetry={() => {
                    void refetch();
                  }}
                />
              ) : items.length === 0 ? (
                <motion.div
                  key="empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.3 }}
                  className="flex items-center justify-center h-full"
                >
                  <EmptyState
                    icon={Package}
                    title="No items found"
                    description={
                      appliedSearchQuery
                        ? "Try adjusting your search or filters"
                        : "Browse the catalog by selecting a category"
                    }
                    variant="minimal"
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="items"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.3 }}
                  className="h-full"
                >
                  <VirtuosoGrid
                    data={items}
                    computeItemKey={(index, item) =>
                      item ? `${item.itemType}:${item.id}` : index
                    }
                    overscan={200}
                    listClassName={gridClassName}
                    itemContent={(index, item) => {
                      if (!item) return null;
                      return (
                        <CatalogItemCard
                          key={item.id}
                          item={item}
                          thumbnailUrl={thumbnails[catalogThumbnailKey(item)]}
                          index={index}
                          onClick={() => handleItemClick(item)}
                          onContextMenu={handleContextMenu}
                          onCreatorClick={onCreatorSelect}
                          isCompact={viewMode === "compact"}
                        />
                      );
                    }}
                    endReached={() => {
                      if (hasNextPage && !isFetchingNextPage && !error) {
                        fetchNextPage();
                      }
                    }}
                    components={{
                      Header: () => <div className="h-8" />,
                      Footer: () =>
                        isFetchingNextPage ? (
                          <div className="h-20 flex items-center justify-center">
                            <div className="flex items-center gap-2 text-[var(--color-text-muted)]">
                              <Loader2 size={20} className="animate-spin" />
                              <span>Loading more...</span>
                            </div>
                          </div>
                        ) : error ? (
                          <CatalogLoadError
                            error={error}
                            busy={isFetching}
                            onRetry={() => {
                              if (isFetchNextPageError && hasNextPage) {
                                void fetchNextPage();
                              } else {
                                void refetch();
                              }
                            }}
                          />
                        ) : null,
                    }}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <CatalogItemContextMenu
          activeMenu={contextMenu}
          onClose={() => setContextMenu(null)}
          onDownloadObj={handleDownloadObj}
          onDownloadTexture={handleDownloadTexture}
          onDownloadTemplate={handleDownloadTemplate}
          onCopyAssetId={handleCopyAssetId}
        />
      </div>
    </TooltipProvider>
  );
};
export default CatalogTab;
