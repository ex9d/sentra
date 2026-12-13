import { api } from "@renderer/api";
import { useQuery } from "@tanstack/react-query";

const EMPTY_CATALOG: Awaited<ReturnType<typeof api.searchCatalogDb>> = [];

export function useCatalogSearch(query: string, maxResults: number) {
  const { data: count } = useQuery({
    queryKey: ["command-palette", "catalog-count"],
    queryFn: () => api.getCatalogItemCount(),
    staleTime: 60_000,
    retry: false,
  });
  const { data, isFetching, isError } = useQuery({
    queryKey: ["command-palette", "catalog", query, maxResults],
    queryFn: () => api.searchCatalogDb(query, maxResults),
    enabled: Boolean(query),
    staleTime: 60_000,
    retry: false,
  });
  return {
    results: data ?? EMPTY_CATALOG,
    isLoading: isFetching,
    isError,
    itemCount: count ?? 0,
  };
}
