import { readConfig } from "@renderer/api/data";
import { platform } from "@renderer/api/platform";
import { Button, buttonVariants } from "@renderer/components/UI/buttons/Button";
import { invokeNative, type ProfilePreview } from "@renderer/api/native";
import { useAccountsManager } from "@renderer/hooks/queries";
import { useQuery } from "@tanstack/react-query";
import {
  Copy,
  Download,
  FileUp,
  LoaderCircle,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  MAX_PROFILE_BYTES,
  normalizeServerHistory,
  quickProfiles,
  quickProfileSource,
  serverJoinLink,
  type ServerVisit,
} from "./nativePanelData";
export const nativeButton = buttonVariants({
  variant: "outline",
  size: "sm",
  className: "gap-2",
});
export const nativeInput =
  "w-full rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-3 py-2.5 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] outline-none focus:border-[var(--accent-color)] focus:ring-2 focus:ring-[var(--accent-color-ring)] transition-colors hover:border-[var(--color-border-strong)]";
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "The operation failed";
const emptyVisits: ServerVisit[] = [];
export function ServerHistoryPanel({ privacyMode }: { privacyMode?: boolean }) {
  const { accounts = [] } = useAccountsManager();
  const {
    data: history,
    error,
    isPending,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["native", "serverHistory"],
    queryFn: () => readConfig<unknown>("serverHistory"),
    select: normalizeServerHistory,
  });
  const visits = history?.visits ?? emptyVisits;
  const [query, setQuery] = useState("");
  const [accountFilter, setAccountFilter] = useState("all");
  const [pending, setPending] = useState<{
    id: string;
    action: "join" | "copy";
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const currentRef = useRef({ visits, accounts, privacyMode });
  currentRef.current = { visits, accounts, privacyMode };
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const accountOptions = useMemo(() => {
    const savedIds = new Set(visits.map((visit) => visit.accountId));
    return accounts.filter((account) => savedIds.has(account.id));
  }, [visits, accounts]);
  const visibleAccountFilter =
    privacyMode ||
    (accountFilter !== "all" &&
      accountFilter !== "removed" &&
      !accountOptions.some((account) => account.id === accountFilter))
      ? "all"
      : accountFilter;
  const filteredVisits = useMemo(() => {
    const search = privacyMode ? "" : query.trim().toLowerCase();
    const selected = visibleAccountFilter;
    return visits.filter((visit) => {
      const account = accounts.find((entry) => entry.id === visit.accountId);
      if (selected === "removed" && account) return false;
      if (
        selected !== "all" &&
        selected !== "removed" &&
        visit.accountId !== selected
      )
        return false;
      return (
        !search ||
        `${account?.username ?? ""} ${account?.displayName ?? ""} ${visit.placeId} ${visit.jobId}`
          .toLowerCase()
          .includes(search)
      );
    });
  }, [visits, accounts, privacyMode, query, visibleAccountFilter]);
  const perform = async (visit: ServerVisit, action: "join" | "copy") => {
    if (!mountedRef.current || pendingRef.current) return;
    const current = currentRef.current;
    const latest = current.visits.find((entry) => entry.id === visit.id);
    if (
      !latest ||
      latest.accountId !== visit.accountId ||
      latest.placeId !== visit.placeId ||
      latest.jobId !== visit.jobId
    ) {
      setFailure("That visit changed. Refresh history and choose it again.");
      return;
    }
    if (action === "copy" && current.privacyMode) return;
    if (
      action === "join" &&
      !current.accounts.some(
        (account) => account.id === visit.accountId && account.cookie,
      )
    ) {
      setFailure("Sign in to this account before rejoining its server.");
      return;
    }
    pendingRef.current = true;
    setPending({ id: visit.id, action });
    setFailure(null);
    setNotice(null);
    try {
      if (action === "copy") {
        try {
          if (!navigator.clipboard?.writeText) throw new Error("Unavailable");
          await navigator.clipboard.writeText(serverJoinLink(visit));
        } catch {
          throw new Error(
            "Could not copy the join link to the clipboard. Try again.",
          );
        }
      } else {
        await invokeNative("roblox_launch", {
          request: {
            accountId: visit.accountId,
            target: {
              kind: "server",
              placeId: visit.placeId,
              jobId: visit.jobId,
            },
          },
        });
      }
      if (mountedRef.current)
        setNotice(
          action === "copy"
            ? "Exact server join link copied."
            : "Client launched for the selected server. Roblox will confirm access.",
        );
    } catch (error) {
      if (mountedRef.current) setFailure(errorText(error));
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) setPending(null);
    }
  };
  return (
    <section aria-label="Server history" className="space-y-4">
      <p className="text-sm text-[var(--color-text-muted)]">
        Recent servers confirmed by Roblox logs. Rejoining requires the server
        to still exist and allow your account.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[180px] flex-1">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-3 text-[var(--color-text-muted)]"
          />
          <input
            aria-label="Search server history"
            className={`${nativeInput} pl-9 text-sm`}
            value={privacyMode ? "" : query}
            onChange={(event) => setQuery(event.target.value)}
            disabled={privacyMode}
            placeholder={
              privacyMode
                ? "History details hidden"
                : "Search account, place, or server…"
            }
          />
        </label>
        <select
          aria-label="Filter history by account"
          className={`${nativeInput} w-auto text-sm`}
          value={visibleAccountFilter}
          onChange={(event) => setAccountFilter(event.target.value)}
          disabled={privacyMode}
        >
          <option value="all">All accounts</option>
          {!privacyMode &&
            accountOptions.map((account) => (
              <option key={account.id} value={account.id}>
                {account.displayName || account.username}
              </option>
            ))}
          {!privacyMode && <option value="removed">Removed accounts</option>}
        </select>
        <button
          type="button"
          className={nativeButton}
          disabled={isFetching}
          onClick={() => {
            setFailure(null);
            setNotice(null);
            void refetch();
          }}
        >
          <RefreshCw size={14} className={isFetching ? "animate-spin" : ""} />{" "}
          Refresh history
        </button>
      </div>
      {(error || failure) && (
        <p role="alert" className="text-sm text-red-400">
          {privacyMode
            ? "Could not complete the history action. Turn off privacy mode to view details."
            : (failure ?? `Could not load server history: ${errorText(error)}`)}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-emerald-400">
          {notice}
        </p>
      )}
      {history && history.ignored > 0 && (
        <p className="text-xs text-amber-400">
          {history.ignored} invalid history{" "}
          {history.ignored === 1 ? "entry was" : "entries were"} skipped.
        </p>
      )}
      {isPending && (
        <p
          role="status"
          className="flex items-center gap-2 py-8 text-sm text-[var(--color-text-muted)]"
        >
          <LoaderCircle size={16} className="animate-spin" /> Loading server
          history…
        </p>
      )}
      {!isPending && !error && !visits.length && (
        <div className="rounded-xl border border-dashed border-[var(--color-border)] p-10 text-center text-sm text-[var(--color-text-muted)]">
          Your confirmed server visits appear here after launching a game.
        </div>
      )}
      {!!visits.length && (
        <p className="text-xs text-[var(--color-text-muted)]">
          {filteredVisits.length} of {visits.length}{" "}
          {visits.length === 1 ? "visit" : "visits"} · newest first
          {isFetching ? " · refreshing…" : ""}
        </p>
      )}
      {!!visits.length && !filteredVisits.length && (
        <p className="py-8 text-center text-sm text-[var(--color-text-muted)]">
          No visits match your search and account filter.
        </p>
      )}
      {filteredVisits.map((visit) => {
        const account = accounts.find((entry) => entry.id === visit.accountId);
        const joining = pending?.id === visit.id && pending.action === "join";
        const copying = pending?.id === visit.id && pending.action === "copy";
        return (
          <div
            key={visit.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] p-4"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {privacyMode
                  ? "Game hidden · Account"
                  : `Place ${visit.placeId} · ${account?.username ?? "Removed account"}`}
              </p>
              <p className="mt-1 truncate text-xs text-[var(--color-text-muted)]">
                {new Date(visit.visitedAt).toLocaleString()} ·{" "}
                {privacyMode ? "Hidden server ID" : visit.jobId}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={nativeButton}
                disabled={Boolean(pending) || privacyMode}
                title={
                  privacyMode
                    ? "Turn off privacy mode to copy server links."
                    : "Copy a link to this exact server"
                }
                onClick={() => void perform(visit, "copy")}
              >
                {copying ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Copy size={14} />
                )}{" "}
                Copy join link
              </button>
              <button
                type="button"
                className={nativeButton}
                disabled={Boolean(pending) || !account?.cookie}
                title={
                  !account
                    ? "This account was removed from Sentra."
                    : !account.cookie
                      ? "Sign in to this account before rejoining."
                      : "Rejoin this exact server"
                }
                onClick={() => void perform(visit, "join")}
              >
                {joining ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Play size={14} />
                )}{" "}
                {joining ? "Rejoining…" : "Rejoin"}
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
const profileLabels: Record<string, string> = {
  fpsCapEnabled: "FPS limit",
  fpsCap: "Maximum frame rate",
  lowGraphics: "Graphics mode",
  autoRestart: "Auto-rejoin",
  maxRestartAttempts: "Maximum rejoin attempts",
  restartDelaySeconds: "Rejoin delay",
};
const profileValue = (key: string, value: unknown) =>
  key === "lowGraphics"
    ? value
      ? "Reduced"
      : "Standard"
    : key === "fpsCap"
      ? `${value} FPS`
      : key === "restartDelaySeconds"
        ? `${value} seconds`
        : typeof value === "boolean"
          ? value
            ? "On"
            : "Off"
          : String(value);

export function PerformancePanel() {
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<{
    data: ProfilePreview;
    revision: number;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | "export" | null>(null);
  const busyRef = useRef(false);
  const revisionRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    revisionRef.current++;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const execute = async (
    kind: "preview" | "apply" | "export",
    operation: () => Promise<void>,
    revision?: number,
  ) => {
    if (!mountedRef.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setFailure(null);
    setNotice(null);
    try {
      await operation();
    } catch (error) {
      if (
        mountedRef.current &&
        (revision === undefined || revisionRef.current === revision)
      )
        setFailure(errorText(error));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(null);
    }
  };
  const replaceSource = (text: string) => {
    revisionRef.current++;
    setSource(text);
    setPreview(null);
    setFailure(null);
    setNotice(null);
    return revisionRef.current;
  };
  const previewSource = (
    readText: () => Promise<string>,
    revision: number,
    replace = false,
  ) => {
    if (busyRef.current) return;
    setPreview(null);
    void execute(
      "preview",
      async () => {
        const text = await readText();
        if (!mountedRef.current || revisionRef.current !== revision) return;
        if (new TextEncoder().encode(text).length > MAX_PROFILE_BYTES)
          throw new Error("Profiles must be smaller than 64 KiB.");
        if (replace) setSource(text);
        const parsed = await invokeNative("performance_parse", { text });
        if (mountedRef.current && revisionRef.current === revision)
          setPreview({ data: parsed, revision });
      },
      revision,
    );
  };
  const loadFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busyRef.current) return;
    const revision = ++revisionRef.current;
    previewSource(
      async () => {
        if (file.size > MAX_PROFILE_BYTES)
          throw new Error("Profiles must be smaller than 64 KiB.");
        return file.text();
      },
      revision,
      true,
    );
  };
  const entries = preview
    ? Object.entries(preview.data.settings).filter(
        ([, value]) => value !== undefined && value !== null,
      )
    : [];
  const windowsOnly = ["fpsCapEnabled", "fpsCap", "lowGraphics"];
  const supportedEntries = entries.filter(
    ([key]) => platform.isWindows || !windowsOnly.includes(key),
  );
  const unsupportedPlatformFields = entries
    .filter(([key]) => !platform.isWindows && windowsOnly.includes(key))
    .map(([key]) => profileLabels[key] ?? key);
  return (
    <section aria-label="Performance profiles" className="max-w-3xl space-y-5">
      <div>
        <h2 className="font-semibold">Portable performance profiles</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--color-text-muted)]">
          Import a performance profile, review exactly what is supported, then
          apply it. Profiles contain no accounts or credentials. Saved FPS and
          graphics preferences are available on Windows; restart settings work
          on both Windows and macOS.
        </p>
      </div>
      <div className="space-y-2 rounded-xl border border-[var(--color-border)] p-4">
        <h3 className="text-sm font-medium">Quick profiles</h3>
        <p className="text-xs text-[var(--color-text-muted)]">
          Choose a starting point to preview. Settings are saved only when you
          apply them.
        </p>
        <div className="flex flex-wrap gap-2">
          {quickProfiles.map((profile) => (
            <button
              type="button"
              key={profile.name}
              className={nativeButton}
              disabled={Boolean(busy)}
              title={profile.description}
              onClick={() => {
                if (busyRef.current) return;
                const text = quickProfileSource(profile.settings);
                const revision = replaceSource(text);
                previewSource(async () => text, revision);
              }}
            >
              {profile.name}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className={`${nativeButton} cursor-pointer`}>
          <FileUp size={15} /> Choose JSON profile
          <input
            aria-label="Choose JSON profile"
            className="sr-only"
            type="file"
            accept=".json,application/json"
            onChange={loadFile}
            disabled={Boolean(busy)}
          />
        </label>
        <button
          type="button"
          className={nativeButton}
          disabled={Boolean(busy)}
          onClick={() =>
            void execute("export", async () => {
              const text = await invokeNative("performance_export", {});
              if (!mountedRef.current) return;
              const path = await invokeNative("file_pick", {
                purpose: "assetSave",
                suggestedName: "sentra-performance.json",
              });
              if (path && mountedRef.current) {
                await invokeNative("file_save_text", { path, text });
                if (mountedRef.current)
                  setNotice("Profile exported without account data.");
              }
            })
          }
        >
          <Download size={15} /> Export current profile
        </button>
      </div>
      <label className="block text-sm">
        Profile JSON
        <textarea
          className={`${nativeInput} mt-2 h-40 resize-y font-mono text-xs`}
          value={source}
          onChange={(event) => replaceSource(event.target.value)}
          disabled={busy === "apply"}
          spellCheck={false}
          placeholder={
            '{"format":"sentra-performance","version":1,"settings":{"fpsCap":60}}'
          }
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={nativeButton}
          disabled={Boolean(busy) || !source.trim()}
          onClick={() => previewSource(async () => source, revisionRef.current)}
        >
          Preview changes
        </button>
        <span className="text-xs text-[var(--color-text-muted)]">
          JSON profiles up to 64 KiB
        </span>
        {busy && (
          <span
            role="status"
            className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]"
          >
            <LoaderCircle size={14} className="animate-spin" />
            {busy === "preview"
              ? "Preparing preview…"
              : busy === "apply"
                ? "Saving settings…"
                : "Exporting profile…"}
          </span>
        )}
      </div>
      {preview && (
        <div className="space-y-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-strong)] p-5">
          <h3 className="text-sm font-semibold">
            Recognized performance profile
          </h3>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {supportedEntries.map(([key, value]) => (
              <div key={key}>
                <dt className="text-[var(--color-text-muted)]">
                  {profileLabels[key] ?? key}
                </dt>
                <dd className="mt-1 font-mono">{profileValue(key, value)}</dd>
              </div>
            ))}
          </dl>
          {!supportedEntries.length && (
            <p className="text-sm text-[var(--color-text-muted)]">
              This profile has no supported setting changes.
            </p>
          )}
          {preview.data.ignoredFields.length > 0 && (
            <p role="status" className="text-sm text-amber-400">
              Not applied: {preview.data.ignoredFields.join(", ")}. These fields
              use values or settings Sentra does not support.
            </p>
          )}
          {unsupportedPlatformFields.length > 0 && (
            <p role="status" className="text-sm text-amber-400">
              Windows only, not applied here:{" "}
              {unsupportedPlatformFields.join(", ")}.
            </p>
          )}
          <Button
            className="gap-2"
            disabled={
              Boolean(busy) ||
              !supportedEntries.length ||
              preview.revision !== revisionRef.current
            }
            onClick={() => {
              if (preview.revision !== revisionRef.current) return;
              const snapshot = preview;
              void execute("apply", async () => {
                await invokeNative("performance_apply", {
                  profile: Object.fromEntries(supportedEntries),
                });
                if (!mountedRef.current) return;
                setNotice(
                  platform.isWindows
                    ? "Supported settings saved. Client settings are applied on the next launch."
                    : "Supported restart settings saved. Windows-only client preferences were not applied.",
                );
                if (revisionRef.current === snapshot.revision) setPreview(null);
              });
            }}
          >
            Apply supported settings
          </Button>
        </div>
      )}
      {failure && (
        <p role="alert" className="text-sm text-red-400">
          {failure}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-emerald-400">
          {notice}
        </p>
      )}
    </section>
  );
}
export function DiagnosticsPanel() {
  const [report, setReport] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const generate = async (save: boolean) => {
    setBusy(true);
    setFailure(null);
    try {
      const text = await invokeNative("diagnostics_get", {});
      setReport(text);
      if (save) {
        const path = await invokeNative("file_pick", {
          purpose: "diagnostics",
          suggestedName: "sentra-diagnostics.txt",
        });
        if (path) await invokeNative("file_save_text", { path, text });
      }
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Diagnostics" className="space-y-5">
      <div className="flex items-start gap-3 rounded-xl border border-[var(--color-border)] p-5">
        <ShieldCheck
          size={22}
          className="shrink-0 text-[var(--accent-color-text)]"
        />
        <div>
          <h2 className="text-sm font-semibold">Review before sharing</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--color-text-muted)]">
            Reports use bounded log excerpts and redact recognized cookies,
            authentication tickets, personal paths, addresses, and identifiers.
            Always review the report for information you do not want to share.
          </p>
        </div>
      </div>
      <div className="flex gap-3">
        <button
          className={nativeButton}
          disabled={busy}
          onClick={() => void generate(false)}
        >
          {busy && <LoaderCircle size={14} className="animate-spin" />}Generate
          preview
        </button>
        <button
          className={nativeButton}
          disabled={busy}
          onClick={() => void generate(true)}
        >
          <Download size={14} />
          Save report
        </button>
      </div>
      {failure && (
        <p role="alert" className="text-sm text-red-400">
          {failure}
        </p>
      )}
      {report && (
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-strong)] p-4 text-xs leading-5">
          {report}
        </pre>
      )}
    </section>
  );
}
