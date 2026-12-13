import { api } from "@renderer/api";
import * as Flags from "country-flag-icons/react/3x2";
import countries from "i18n-iso-countries";
import enLocale from "i18n-iso-countries/langs/en.json";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Copy,
  Loader2,
  RefreshCw,
  Search,
  Server,
  Wifi,
} from "lucide-react";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import CustomCheckbox from "../../components/UI/buttons/CustomCheckbox";
import { ConfirmModal } from "../../components/UI/dialogs/ConfirmModal";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/UI/display/Tooltip";
import { EmptyState } from "../../components/UI/feedback/EmptyState";
import { ErrorMessage } from "../../components/UI/feedback/ErrorMessage";
import { useGameServers } from "../../hooks/queries/index";
import { useServerStore } from "../../stores/serverStore";
import { GameServer } from "../../types";
import { getPingColor } from "../../utils/serverUtils";
countries.registerLocale(enLocale);
const RegionDisplay = ({ regionString }: { regionString: string }) => {
  const renderSimpleRegion = (text: string) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={`truncate ${text === "Queued" ? "text-yellow-400" : ""} ${text === "Locating..." ? "text-blue-400" : ""}`}
        >
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
  if (
    !regionString ||
    regionString === "Unknown" ||
    regionString === "Failed" ||
    regionString === "Full/Restricted" ||
    regionString === "Queued" ||
    regionString === "Locating..." ||
    regionString === "Full"
  ) {
    return renderSimpleRegion(regionString || "Unknown");
  }
  const parts = regionString.split(",");
  if (parts.length < 2) {
    return renderSimpleRegion(regionString);
  }
  const countryCode = parts[0].trim().toUpperCase();
  const regionName = parts.slice(1).join(",").trim();
  const FlagComponent = (Flags as any)[countryCode];
  const countryName = countries.getName(countryCode, "en") || countryCode;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-2 truncate">
          {FlagComponent ? (
            <div className="w-5 shrink-0">
              <FlagComponent className="w-full rounded-[2px]" />
            </div>
          ) : (
            <span className="text-xs font-bold">{countryCode}</span>
          )}
          <span className="truncate">{regionName}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent>{`${countryName}, ${regionName}`}</TooltipContent>
    </Tooltip>
  );
};
interface ServersListProps {
  placeId: string;
  onJoin: (jobId: string) => void;
}
type SortKey = "ping" | "playing" | "region" | null;
type SortDirection = "asc" | "desc";
const exactJobId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unavailableRegions = ["Full", "Full/Restricted", "Queued"];
const canMakeJoinLink = ({ placeId, id }: GameServer) =>
  /^[0-9]+$/.test(placeId) &&
  Number.isSafeInteger(Number(placeId)) &&
  Number(placeId) > 0 &&
  exactJobId.test(id);
const isOpen = (server: GameServer) =>
  server.playing < server.maxPlayers &&
  !unavailableRegions.includes(server.region);

const ServersList = ({ placeId, onJoin }: ServersListProps) => {
  const [excludeFullGames, setExcludeFullGames] = useState(false);
  const [checkingRegions, setCheckingRegions] = useState<
    Record<string, boolean>
  >({});
  const [preferenceLoaded, setPreferenceLoaded] = useState(false);
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  const [savingPreference, setSavingPreference] = useState(false);
  const preferenceSaveInFlight = useRef(false);
  const [copyFeedback, setCopyFeedback] = useState<{
    text: string;
    failed: boolean;
  } | null>(null);
  const [copyingLink, setCopyingLink] = useState(false);
  const copyInFlight = useRef(false);
  const [search, setSearch] = useState("");
  const [minimumSlots, setMinimumSlots] = useState(0);
  const [populationOrder, setPopulationOrder] = useState<"Asc" | "Desc">(
    "Desc",
  );
  const [locateRegions, setLocateRegions] = useState(false);
  const generation = useRef(0);
  const pendingChecks = useRef(new Set<string>());
  const attemptedChecks = useRef(new Set<string>());
  const [sortKey, setSortKey] = useState<SortKey>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [selectedServer, setSelectedServer] = useState<{
    placeId: string;
    id: string;
  } | null>(null);
  const selectedServerId =
    selectedServer?.placeId === placeId ? selectedServer.id : null;
  const { regions, setRegion, clearRegions } = useServerStore();
  useEffect(() => {
    generation.current += 1;
    pendingChecks.current = new Set();
    attemptedChecks.current = new Set();
    setCheckingRegions({});
    setSelectedServer(null);
    setCopyFeedback(null);
    setSearch("");
    setLocateRegions(false);
    clearRegions();
    return () => {
      generation.current += 1;
    };
  }, [placeId, clearRegions]);
  const {
    data: serversData,
    isLoading: isLoadingServers,
    error: serversError,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isFetching,
    refetch,
  } = useGameServers(
    placeId,
    excludeFullGames,
    preferenceLoaded && !!placeId,
    populationOrder,
  );
  const servers = useMemo(() => {
    if (!serversData?.pages) return [];
    const seen = new Set<string>();
    return serversData.pages
      .flatMap((page) => page.data)
      .filter((s) => {
        if (s.placeId !== placeId || seen.has(s.id)) return false;
        seen.add(s.id);
        return true;
      });
  }, [serversData, placeId]);
  const error =
    serversError && !isFetchNextPageError ? "Failed to load servers." : null;
  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      if (key === "playing") {
        setSortDirection("desc");
      } else {
        setSortDirection("asc");
      }
    }
  };
  const serversWithPreservedRegions = useMemo(() => {
    return servers.map((s) => {
      const storedRegion = regions[s.id];
      if (storedRegion) {
        return { ...s, region: storedRegion };
      }
      return s;
    });
  }, [servers, regions]);
  const filteredServers = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return serversWithPreservedRegions.filter((server) => {
      const slots = server.maxPlayers - server.playing;
      if (excludeFullGames && !isOpen(server)) return false;
      if (minimumSlots > 0 && slots < minimumSlots) return false;
      return (
        !needle ||
        `${server.id} ${server.region}`.toLowerCase().includes(needle)
      );
    });
  }, [serversWithPreservedRegions, excludeFullGames, minimumSlots, search]);
  const sortedServers = React.useMemo(() => {
    if (!sortKey) return filteredServers;
    return [...filteredServers].sort((a, b) => {
      // Missing ping must sort last in either direction, never as a fast server.
      if (sortKey === "ping") {
        if (a.ping < 0) return b.ping < 0 ? 0 : 1;
        if (b.ping < 0) return -1;
      }
      let aValue = a[sortKey];
      let bValue = b[sortKey];
      if (typeof aValue === "string" && typeof bValue === "string") {
        aValue = aValue.toLowerCase();
        bValue = bValue.toLowerCase();
      }
      if (aValue < bValue) return sortDirection === "asc" ? -1 : 1;
      if (aValue > bValue) return sortDirection === "asc" ? 1 : -1;
      return 0;
    });
  }, [filteredServers, sortKey, sortDirection]);
  const firstOpenServer = sortedServers.find(
    (server) => isOpen(server) && canMakeJoinLink(server),
  );
  useEffect(() => {
    let active = true;
    api
      .getExcludeFullGames()
      .then((saved) => {
        if (active) setExcludeFullGames(saved);
      })
      .catch(() => {
        if (active)
          setPreferenceError(
            "Could not load server preferences. You can still browse servers.",
          );
      })
      .finally(() => {
        if (active) setPreferenceLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const toggleExcludeFull = async () => {
    if (!preferenceLoaded || preferenceSaveInFlight.current) return;
    preferenceSaveInFlight.current = true;
    setSavingPreference(true);
    const next = !excludeFullGames;
    setExcludeFullGames(next);
    setPreferenceError(null);
    try {
      await api.setExcludeFullGames(next);
    } catch {
      setPreferenceError(
        "Could not save the filter. It applies for this view only.",
      );
    } finally {
      preferenceSaveInFlight.current = false;
      setSavingPreference(false);
    }
  };
  const copyJoinLink = async (server: GameServer) => {
    if (
      copyInFlight.current ||
      server.placeId !== placeId ||
      !canMakeJoinLink(server)
    )
      return;
    copyInFlight.current = true;
    setCopyingLink(true);
    setCopyFeedback(null);
    const scope = generation.current;
    const link = new URL("https://www.roblox.com/games/start");
    link.searchParams.set("placeId", server.placeId);
    link.searchParams.set("gameInstanceId", server.id);
    try {
      await navigator.clipboard.writeText(link.toString());
      if (generation.current === scope)
        setCopyFeedback({ text: "Server join link copied.", failed: false });
    } catch {
      if (generation.current === scope)
        setCopyFeedback({
          text: "Could not copy the server join link. Try again.",
          failed: true,
        });
    } finally {
      copyInFlight.current = false;
      setCopyingLink(false);
    }
  };
  const checkRobloxStatus = useCallback(
    async (server: GameServer) => {
      if (server.placeId !== placeId) return;
      const scope = generation.current;
      const pending = pendingChecks.current;
      if (pending.has(server.id) || pending.size >= 2) return;
      pending.add(server.id);
      attemptedChecks.current.add(server.id);
      setCheckingRegions((previous) => ({ ...previous, [server.id]: true }));
      try {
        const region = await api.getServerRegion(server.placeId, server.id);
        if (generation.current === scope) setRegion(server.id, region);
      } catch {
        if (generation.current === scope) setRegion(server.id, "Failed");
      } finally {
        pending.delete(server.id);
        if (generation.current === scope)
          setCheckingRegions((previous) => {
            const next = { ...previous };
            delete next[server.id];
            return next;
          });
      }
    },
    [setRegion, placeId],
  );
  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetching) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [hasNextPage, isFetching, fetchNextPage]);
  const observerRef = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => {
    if (!locateRegions) return;
    const candidates = filteredServers.filter(
      (server) =>
        server.region === "Unknown" && !attemptedChecks.current.has(server.id),
    );
    candidates
      .slice(0, Math.max(0, 2 - pendingChecks.current.size))
      .forEach((server) => void checkRobloxStatus(server));
  }, [filteredServers, locateRegions, checkingRegions, checkRobloxStatus]);
  useEffect(() => {
    if (
      isFetchNextPageError ||
      !observerRef.current ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries.some((entry) => entry.isIntersecting)) {
          handleLoadMore();
        }
      },
      { threshold: 0.1 },
    );
    observer.observe(observerRef.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [
    handleLoadMore,
    isFetchNextPageError,
    sortedServers.length,
    isLoadingServers,
  ]);
  return (
    <div className="flex flex-col h-full bg-[var(--color-app-bg)]/50 rounded-lg border border-[var(--color-border)]/50 overflow-hidden">
      <div className="shrink-0 min-h-12 bg-[var(--color-surface)]/50 border-b border-[var(--color-border)]/50 flex flex-wrap items-center justify-between gap-3 px-4 py-2 z-20">
        <div className="text-sm font-medium text-[var(--color-text-secondary)]">
          {sortedServers.length > 0
            ? `${sortedServers.length} Servers`
            : "Server List"}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Server population order"
            value={populationOrder}
            onChange={(event) => {
              setPopulationOrder(event.target.value as "Asc" | "Desc");
              setSortKey(null);
            }}
            className="text-xs bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] rounded px-2 py-1.5"
          >
            <option value="Desc">Most populated first</option>
            <option value="Asc">Least populated first</option>
          </select>
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            aria-label="Refresh servers"
            title="Refresh servers"
            className="pressable p-1.5 rounded text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
          >
            <RefreshCw size={14} className={isFetching ? "animate-spin" : ""} />
          </button>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="flex items-center gap-2">
                <CustomCheckbox
                  checked={excludeFullGames}
                  disabled={!preferenceLoaded || savingPreference}
                  ariaLabel="Exclude full servers"
                  onChange={() => void toggleExcludeFull()}
                />
                <span
                  className="text-xs text-[var(--color-text-secondary)] select-none cursor-pointer hover:text-[var(--color-text-secondary)] transition-colors"
                  onClick={() => void toggleExcludeFull()}
                >
                  Exclude Full
                </span>
              </div>
            </TooltipTrigger>
            <TooltipContent>Exclude servers that are full</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="shrink-0 flex flex-wrap items-center gap-3 px-4 py-2 border-b border-[var(--color-border)]/50">
        <label className="flex flex-1 min-w-36 items-center gap-2 text-[var(--color-text-muted)]">
          <Search size={14} aria-hidden="true" />
          <input
            aria-label="Search servers"
            placeholder="Search job ID or region…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full bg-transparent outline-none text-xs text-[var(--color-text-primary)]"
          />
        </label>
        <select
          aria-label="Minimum free slots"
          value={minimumSlots}
          onChange={(event) => setMinimumSlots(Number(event.target.value))}
          className="text-xs bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] rounded px-2 py-1.5"
        >
          <option value={0}>Any free slots</option>
          {[1, 2, 5, 10].map((slots) => (
            <option key={slots} value={slots}>
              {slots}+ free slots
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={locateRegions}
          onClick={() => setLocateRegions((value) => !value)}
          title="Locate loaded servers using Roblox join information and ipapi.co. Locations are approximate."
          className="pressable text-xs px-2 py-1.5 rounded border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]"
        >
          {locateRegions ? "Pause lookup" : "Locate regions"}
        </button>
        <button
          type="button"
          disabled={!firstOpenServer || isLoadingServers || !preferenceLoaded}
          onClick={() => firstOpenServer && setSelectedServer(firstOpenServer)}
          title="Select the first open server in the loaded results"
          className="pressable inline-flex items-center gap-1.5 rounded border border-[var(--color-border)] px-2 py-1.5 text-xs text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
        >
          <ArrowRight size={13} aria-hidden="true" />
          Join first open
        </button>
      </div>
      {(search || minimumSlots > 0 || sortKey) && (
        <p className="px-4 py-1.5 text-3xs text-[var(--color-text-muted)]">
          Search, free-slot filters and column sorting apply to loaded servers.
        </p>
      )}
      <div className="flex-1 flex flex-col overflow-hidden">
        {copyFeedback && (
          <p
            role={copyFeedback.failed ? "alert" : "status"}
            className={`px-4 py-2 text-xs ${copyFeedback.failed ? "text-yellow-400" : "text-[var(--color-text-secondary)]"}`}
          >
            {copyFeedback.text}
          </p>
        )}
        {preferenceError && (
          <p role="alert" className="px-4 py-2 text-xs text-yellow-400">
            {preferenceError}
          </p>
        )}
        {error && (
          <div className="p-4">
            <ErrorMessage message={error} variant="banner" />
          </div>
        )}

        <div className="flex-1 overflow-hidden relative">
          {isLoadingServers || !preferenceLoaded ? (
            <div
              role="status"
              className="flex h-full items-center justify-center gap-2 text-sm text-[var(--color-text-muted)]"
            >
              <Loader2 size={16} className="animate-spin" />
              Loading servers…
            </div>
          ) : sortedServers.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center">
              <EmptyState
                icon={Server}
                title="No servers found"
                description="Try adjusting your filters or check back later."
                className="py-8"
              />
              {hasNextPage && (
                <button
                  type="button"
                  disabled={isFetching}
                  onClick={handleLoadMore}
                  className="pressable text-xs text-[var(--accent-color-text)] px-3 py-2"
                >
                  {isFetchingNextPage
                    ? "Loading more servers…"
                    : isFetchNextPageError
                      ? "Retry loading more servers"
                      : "Load more servers"}
                </button>
              )}
            </div>
          ) : (
            <div className="h-full w-full overflow-auto scrollbar-thin">
              <table className="min-w-full table-fixed divide-y divide-[var(--color-border)] text-sm">
                <thead className="bg-[var(--color-surface)]/50 sticky top-0 z-10 backdrop-blur-sm">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-[var(--color-text-secondary)] text-xs uppercase tracking-wider w-[30%]">
                      Job ID
                    </th>
                    {(
                      [
                        ["region", "Region", "w-[25%]"],
                        ["playing", "Players", "w-[15%]"],
                        ["ping", "Ping", "w-[15%]"],
                      ] as const
                    ).map(([key, label, width]) => (
                      <th
                        key={key}
                        aria-sort={
                          sortKey === key
                            ? sortDirection === "asc"
                              ? "ascending"
                              : "descending"
                            : undefined
                        }
                        className={`px-4 py-3 text-left font-semibold text-[var(--color-text-secondary)] text-xs uppercase tracking-wider ${width}`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSort(key)}
                          className="flex items-center gap-2 cursor-pointer select-none uppercase tracking-wider text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors"
                        >
                          {label}
                          {sortKey === key &&
                            (sortDirection === "asc" ? (
                              <ArrowUp size={12} aria-hidden="true" />
                            ) : (
                              <ArrowDown size={12} aria-hidden="true" />
                            ))}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {sortedServers.map((server) => (
                    <tr
                      key={server.id}
                      className="group hover:bg-[var(--color-surface-hover)]/30 transition-colors cursor-pointer"
                      tabIndex={0}
                      aria-label={`Join server ${server.id}`}
                      onKeyDown={(event) => {
                        if (
                          event.target === event.currentTarget &&
                          ["Enter", " "].includes(event.key)
                        ) {
                          event.preventDefault();
                          setSelectedServer(server);
                        }
                      }}
                      onClick={() => setSelectedServer(server)}
                    >
                      <td className="px-4 py-3 align-middle">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <div className="flex-1 min-w-0 font-mono text-xs text-[var(--color-text-muted)] truncate select-all">
                                {server.id}
                              </div>
                            </TooltipTrigger>
                            <TooltipContent>{server.id}</TooltipContent>
                          </Tooltip>
                          {canMakeJoinLink(server) && (
                            <button
                              type="button"
                              aria-label={`Copy join link for server ${server.id}`}
                              title="Copy server join link"
                              disabled={copyingLink}
                              onClick={(event) => {
                                event.stopPropagation();
                                void copyJoinLink(server);
                              }}
                              className="pressable shrink-0 rounded p-1.5 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] disabled:opacity-50"
                            >
                              <Copy size={13} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        <div className="flex items-center gap-2">
                          {checkingRegions[server.id] ? (
                            <span className="text-xs flex items-center gap-1">
                              <Loader2 size={10} className="animate-spin" />
                              Locating…
                            </span>
                          ) : ["Unknown", "Failed"].includes(server.region) ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                void checkRobloxStatus(server);
                              }}
                              disabled={
                                Object.keys(checkingRegions).length >= 2
                              }
                              aria-label={`Locate server ${server.id}`}
                              className="pressable px-2 py-1 rounded bg-[var(--color-surface-hover)] text-xs disabled:opacity-50"
                            >
                              {server.region === "Failed"
                                ? "Retry lookup"
                                : "Locate"}
                            </button>
                          ) : (
                            <RegionDisplay regionString={server.region} />
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        {server.playing}{" "}
                        <span className="text-[var(--color-text-muted)] text-xs">
                          / {server.maxPlayers}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Wifi
                            size={14}
                            className={
                              server.ping < 0
                                ? "text-[var(--color-text-muted)]"
                                : getPingColor(server.ping)
                            }
                          />
                          <span
                            className={`text-xs font-medium ${server.ping < 0 ? "text-[var(--color-text-muted)]" : getPingColor(server.ping)}`}
                          >
                            {server.ping < 0 ? "—" : `${server.ping} ms`}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {hasNextPage && (
                    <tr ref={observerRef}>
                      <td colSpan={4} className="px-6 py-4 text-center">
                        {isFetchingNextPage ? (
                          <div className="flex items-center justify-center gap-2 text-[var(--color-text-muted)] text-sm">
                            <Loader2 className="animate-spin" size={14} />
                            <span>Loading more servers...</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isFetching}
                            onClick={handleLoadMore}
                            className="pressable flex items-center gap-2 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors opacity-70 hover:opacity-100 mx-auto"
                          >
                            <ArrowRight size={14} />
                            {isFetchNextPageError
                              ? "Retry loading more servers"
                              : "Load more servers"}
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        isOpen={selectedServerId !== null}
        onClose={() => setSelectedServer(null)}
        onConfirm={() => {
          if (selectedServerId) {
            onJoin(selectedServerId);
          }
        }}
        title="Join Server"
        message={`Are you sure you want to join server ${selectedServerId}?`}
        confirmText="Join"
        cancelText="Cancel"
      />
    </div>
  );
};
export default ServersList;
