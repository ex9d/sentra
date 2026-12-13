import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useRolimonsData } from "../../avatar/api/useRolimons";
import type { LimitedSearchResult } from "../stores/useCommandPaletteStore";
import { searchService } from "../workers/searchService";

let rolimonsInitStarted = false;
const EMPTY_LIMITEDS: LimitedSearchResult[] = [];

export function useLimitedsSearch(query: string, maxResults: number) {
  const {
    data: rolimonsData,
    isLoading: rolimonsLoading,
    isError: rolimonsError,
  } = useRolimonsData();
  const [status, setStatus] = useState(() => searchService.getStatus());

  useEffect(
    () => searchService.onStatusChange((next) => setStatus({ ...next })),
    [],
  );
  useEffect(() => {
    if (rolimonsInitStarted || !rolimonsData?.items || status.rolimonsReady)
      return;
    try {
      searchService.initRolimons(rolimonsData.items);
      rolimonsInitStarted = true;
    } catch (error) {
      console.warn(
        "[CommandPalette] Limited item search is unavailable",
        error,
      );
    }
  }, [rolimonsData, status.rolimonsReady]);

  const { data, isFetching, isError } = useQuery({
    queryKey: ["command-palette", "limiteds", query, maxResults],
    queryFn: async (): Promise<LimitedSearchResult[]> =>
      (await searchService.searchRolimons(query, maxResults)).map((item) => ({
        ...item,
        type: "limited",
      })),
    enabled: Boolean(query && status.rolimonsReady),
    staleTime: 60_000,
    retry: false,
  });

  return {
    results: data ?? EMPTY_LIMITEDS,
    isLoading: Boolean(query) && (rolimonsLoading || isFetching),
    isError: Boolean(query) && (rolimonsError || isError),
    itemCount: status.rolimonsCount,
  };
}

export function useAllLimiteds() {
  const { data: rolimonsData, isLoading } = useRolimonsData();
  const allLimiteds = rolimonsData?.items
    ? Object.entries(rolimonsData.items)
        .map(([idStr, data]) => {
          const id = parseInt(idStr, 10);
          const arr = data as unknown[];
          const demand = (arr[5] as number) ?? -1;
          const trend = (arr[6] as number) ?? -1;
          const value = arr[3] as number;
          return {
            type: "limited" as const,
            id,
            name: (arr[0] as string) || "",
            acronym: (arr[1] as string) || "",
            rap: (arr[2] as number) || 0,
            value: value === -1 ? null : value,
            demand,
            demandLabel: getDemandLabel(demand),
            trend,
            trendLabel: getTrendLabel(trend),
            isProjected: arr[7] === 1,
            isHyped: arr[8] === 1,
            isRare: arr[9] === 1,
          };
        })
        .sort((a, b) => {
          const aVal = a.value ?? a.rap;
          const bVal = b.value ?? b.rap;
          return bVal - aVal;
        })
    : [];
  return {
    allLimiteds,
    isLoading,
  };
}
function getDemandLabel(demand: number): string {
  const labels: Record<number, string> = {
    [-1]: "None",
    0: "Terrible",
    1: "Low",
    2: "Normal",
    3: "High",
    4: "Amazing",
  };
  return labels[demand] || "Unknown";
}
function getTrendLabel(trend: number): string {
  const labels: Record<number, string> = {
    [-1]: "None",
    0: "Lowering",
    1: "Unstable",
    2: "Stable",
    3: "Raising",
    4: "Fluctuating",
  };
  return labels[trend] || "Unknown";
}
