import { Button } from "@renderer/components/UI/buttons/Button";
import ConfirmModal from "@renderer/components/UI/dialogs/ConfirmModal";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/UI/dialogs/Dialog";
import type { Account } from "@renderer/types";
import type { NativeSession } from "@renderer/api/native";
import { onNativeEvent } from "@renderer/api/native";
import { replaceEqualDeep } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Bot,
  Circle,
  Download,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScanEye,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  Users,
  Save,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  downloadMacro,
  macroApi,
  macroCommand,
  readMacroFile,
  type MacroCommand,
} from "./api";
import BssSettings from "./BssSettings";
import AccountSetup from "./AccountSetup";
import {
  accountSettingsOrUndefined,
  applyAccountSettings,
} from "./accountSettings";
import ProfileTransfer from "./ProfileTransfer";
import PresetLibrary from "./PresetLibrary";
import RoutinePriority from "./RoutinePriority";
import DetourPreview from "./DetourPreview";
import { previewDetours } from "./detourSchedule";
import MacroSettingsNavigation, {
  settingsGuidance,
  type SettingsSection,
} from "./MacroSettingsNavigation";
import MacroWorkspaceNavigation, {
  isMacroToolsPage,
  macroNavFocus,
  pageGuidance,
  type MacroPage,
} from "./MacroWorkspaceNavigation";
import MacroReportingSettings from "./MacroReportingSettings";
import MacroPreferencesSettings, {
  readMacroPreferences,
} from "./MacroPreferencesSettings";
import PlanterTimeline from "./PlanterTimeline";
import PlanterTracks from "./PlanterTracks";
import {
  nextRotationVisit,
  newPlanterTrack,
  planterLanes,
  planterSetupIssue,
  planterTravelIssue,
  rotationFits,
} from "./planterSettings";
import CollectionRoutes from "./CollectionRoutes";
import { recordedTravelSetup } from "./routeEligibility";
import type { NavigationRouteContext } from "./routePreview";
import ClientPreparation, {
  readPreparationProgress,
  type PreparationProgress,
} from "./ClientPreparation";
import MacroDiagnostics, { MacroCaptureSettings } from "./MacroDiagnostics";
import { Field, Help, inputClass, Metric, Panel } from "./controls";
import MacroEditor from "./MacroEditor";
import {
  canUse,
  defaultBssProfile,
  type BssAccountSettings,
  type BssProfile,
  type MacroProgram,
  type MacroSnapshot,
  type PlanterRotation,
  type PlanterSchedule,
} from "./types";

const newProgram = (accountId?: string): MacroProgram => ({
  version: 2,
  id: crypto.randomUUID(),
  name: "Untitled macro",
  actions: [],
  speed: 1,
  loops: 1,
  ...(accountId ? { accountId } : {}),
});

function elapsed(milliseconds: number | undefined): string {
  if (milliseconds === undefined) return "Unavailable";
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function countdownDelay(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted)
      return reject(new DOMException("Cancelled", "AbortError"));
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, 1000);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const scheduleBaseline = (profile: BssProfile) =>
  structuredClone({
    planters: profile.planters,
    collections: profile.collections ?? [],
  });

type ProfileDraft = {
  value: BssProfile;
  baseline: ReturnType<typeof scheduleBaseline>;
};
const defaultProfile = defaultBssProfile();

const startPhaseLabels = {
  savingProfile: "Saving profile",
  refreshingClient: "Refreshing client",
  readingPreferences: "Reading start preferences",
  focusing: "Focusing Roblox",
  submitting: "Submitting macro",
  canceling: "Canceling start",
};
type StartPhase = keyof typeof startPhaseLabels | "preparing" | "countdown";
type PendingStart = {
  controller: AbortController;
  selectionAccountId: string;
  preparingAccountId?: string;
  preparationCancellation?: Promise<unknown>;
};

const unavailableClientMessage =
  "The selected Roblox client is unavailable. Choose an available client before starting.";
const pinnedClientUnavailable = (
  sessions: NativeSession[],
  accountId: string,
  sessionId?: string,
) =>
  !!sessionId &&
  !sessions.some(
    (session) =>
      session.id === sessionId &&
      session.accountId === accountId &&
      session.status === "running",
  );

const clientPin = (session: NativeSession) => ({
  sessionId: session.id,
  accountId: session.accountId,
  pid: session.process.pid,
  startedAt: session.process.startedAt,
  executable: session.process.executable,
  trackerId: session.trackerId,
  userId: session.userId,
  placeId: session.placeId,
  jobId: session.jobId,
});

export default function MacroTab({
  accounts = [],
  accountId,
  selectedAccountIds,
  privacyMode = false,
}: {
  accounts?: Account[];
  accountId?: string | null;
  selectedAccountIds?: string[];
  privacyMode?: boolean;
}) {
  const [page, setCurrentPage] = useState<MacroPage>("bss");
  const [workflow, setWorkflow] = useState<"bss" | "universal">("bss");
  const setPage = (next: MacroPage) => {
    if (["bss", "collect", "planters"].includes(next)) setWorkflow("bss");
    if (next === "universal") setWorkflow("universal");
    setCurrentPage(next);
  };
  const [snapshot, setSnapshot] = useState<MacroSnapshot | null>(null);
  const [clientSelections, setClientSelections] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  const pinClient = useCallback((account: string, session: string) => {
    setClientSelections((current) => new Map(current).set(account, session));
  }, []);
  const [chosenAccountId, setChosenAccountId] = useState(accountId ?? "");
  const [launchTargets, setLaunchTargets] = useState<Record<string, string>>(
    {},
  );
  const [gatherSelections, setGatherSelections] = useState<
    Record<string, string>
  >({});
  const routingFocusAccount = useRef<string | null>(null);
  const focusedRoutingHeading = useRef<HTMLHeadingElement | null>(null);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>("macroMisc");
  const workspaceScroll = useRef<HTMLDivElement>(null);
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  const focusWorkspace = useRef(false);
  const visibleSettingsSection = page === "settings" ? settingsSection : null;
  useLayoutEffect(() => {
    const heading = focusedRoutingHeading.current;
    focusedRoutingHeading.current = null;
    // A checklist shortcut can land farther down on the missing route.
    if (!heading || document.activeElement !== heading) {
      if (workspaceScroll.current) workspaceScroll.current.scrollTop = 0;
      if (focusWorkspace.current)
        workspaceHeading.current?.focus({ preventScroll: true });
    }
    focusWorkspace.current = false;
  }, [page, visibleSettingsSection]);
  const openWorkspacePage = (next: MacroPage) => {
    if (next !== page) focusWorkspace.current = true;
    setPage(next);
  };
  const openWorkspaceSettings = (next: SettingsSection) => {
    if (next !== visibleSettingsSection) focusWorkspace.current = true;
    setSettingsSection(next);
    setPage("settings");
  };
  const [preferencesBusy, setPreferencesBusy] = useState(false);
  const [reportingBusy, setReportingBusy] = useState(false);
  const [reportingOpened, setReportingOpened] = useState(false);
  const [fileTransferBusy, setFileTransferBusy] = useState(false);
  const [presetBusy, setPresetBusy] = useState(false);
  const [setupBusy, setSetupBusy] = useState(false);
  const setupActive = useRef(false);
  const [presetLibraryOpened, setPresetLibraryOpened] = useState(false);
  const [planterEditor, setPlanterEditor] = useState<{
    id: string;
    accountId: string;
    opener: HTMLButtonElement;
  }>();
  const profileTransferBusy =
    fileTransferBusy ||
    presetBusy ||
    setupBusy ||
    preferencesBusy ||
    reportingBusy;
  const fileTransferActive = useRef(false);
  const presetOperationActive = useRef(false);
  const profileTransferActive = useRef(false);
  const profileRevision = useRef(0);
  const snapshotRequest = useRef(0);
  const latestSnapshot = useRef(0);
  const latestSessions = useRef<NativeSession[]>([]);
  const reportTransferWorking = useCallback((working: boolean) => {
    fileTransferActive.current = working;
    profileTransferActive.current =
      working || presetOperationActive.current || setupActive.current;
    setFileTransferBusy(working);
  }, []);
  const reportPresetWorking = useCallback((working: boolean) => {
    presetOperationActive.current = working;
    profileTransferActive.current =
      working || fileTransferActive.current || setupActive.current;
    setPresetBusy(working);
  }, []);
  const reportSetupWorking = useCallback((working: boolean) => {
    setupActive.current = working;
    profileTransferActive.current =
      working || fileTransferActive.current || presetOperationActive.current;
    setSetupBusy(working);
  }, []);
  const [startPhase, setStartPhase] = useState<StartPhase | null>(null);
  const [preparationProgress, setPreparationProgress] =
    useState<PreparationProgress | null>(null);
  const [preparationStartedAt, setPreparationStartedAt] = useState(0);
  const [draft, setDraft] = useState<MacroProgram>(() =>
    newProgram(accountId ?? undefined),
  );
  const [selectedProgramId, setSelectedProgramId] = useState("");
  const [profileDrafts, setProfileDrafts] = useState<
    ReadonlyMap<string, ProfileDraft>
  >(() => new Map());
  const [profileDefaults, setProfileDefaults] = useState<
    ReadonlyMap<string, BssProfile>
  >(() => new Map());
  const [discardAccount, setDiscardAccount] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [logSearch, setLogSearch] = useState("");
  const [logLevel, setLogLevel] = useState(() => {
    try {
      const saved = localStorage.getItem("sentra.macro.logLevel");
      return saved && ["all", "info", "warn", "error"].includes(saved)
        ? saved
        : "all";
    } catch {
      return "all";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("sentra.macro.logLevel", logLevel);
    } catch {
      /* Optional display preference. */
    }
  }, [logLevel]);
  const [logScope, setLogScope] = useState("all");
  const pendingStart = useRef<PendingStart | null>(null);
  const latestPreparationId = useRef(0);
  const operationActive = useRef(false);
  const mounted = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const macroHeading = useRef<HTMLHeadingElement>(null);
  const planterHeading = useRef<HTMLHeadingElement>(null);
  const reportError = useCallback((failure: unknown) => {
    if (mounted.current)
      setError(failure instanceof Error ? failure.message : String(failure));
  }, []);
  const accountSelection = selectedAccountIds ?? (accountId ? [accountId] : []);
  const targetAccountId = accountSelection.includes(chosenAccountId)
    ? chosenAccountId
    : (accountSelection[0] ?? "");
  const sessionId = clientSelections.get(targetAccountId) ?? "";
  const selectedClient = useRef({ accountId: targetAccountId, sessionId });
  selectedClient.current = { accountId: targetAccountId, sessionId };
  const cancelStart = useCallback(
    (mode: "normal" | "emergency" = "normal") => {
      const pending = pendingStart.current;
      if (!pending) return false;
      pendingStart.current = null;
      pending.controller.abort();
      if (mounted.current) {
        setCountdown(null);
        setStartPhase("canceling");
      }
      if (mode !== "emergency" && pending.preparingAccountId) {
        pending.preparationCancellation = macroCommand({
          action: "cancelPreparation",
          accountId: pending.preparingAccountId,
        }).catch((failure) => {
          if (selectedClient.current.accountId === pending.selectionAccountId)
            reportError(failure);
        });
      }
      return true;
    },
    [reportError],
  );
  const refresh = useCallback(async () => {
    const request = ++snapshotRequest.current;
    const revision = profileRevision.current;
    const result = await macroApi.snapshot().catch((failure) => {
      if (mounted.current && request > latestSnapshot.current) throw failure;
    });
    if (!result || !mounted.current || request <= latestSnapshot.current)
      return;
    latestSnapshot.current = request;
    latestSessions.current = result.sessions;
    setSnapshot((current) => {
      // Polling must not undo a native save or replace unchanged editor data.
      const committed = current && revision !== profileRevision.current;
      return {
        ...result,
        profiles: committed
          ? current.profiles
          : replaceEqualDeep(current?.profiles, result.profiles),
        accountSettings: committed
          ? current.accountSettings
          : replaceEqualDeep(current?.accountSettings, result.accountSettings),
      };
    });
  }, []);
  useEffect(
    () =>
      onNativeEvent((event) => {
        const account = pendingStart.current?.preparingAccountId;
        if (event.name !== "macro-preparation-progress" || !account) return;
        const progress = readPreparationProgress(event.payload);
        if (
          !progress ||
          progress.accountId !== account ||
          progress.preparationId < latestPreparationId.current
        )
          return;
        latestPreparationId.current = progress.preparationId;
        setPreparationProgress(progress);
      }),
    [],
  );
  useEffect(() => {
    mounted.current = true;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      if (stopped) return;
      if (document.visibilityState !== "hidden") {
        try {
          await refresh();
        } catch (failure) {
          reportError(failure);
        } finally {
          if (!stopped) setLoading(false);
        }
      }
      if (!stopped) timer = window.setTimeout(() => void poll(), 1000);
    };
    void poll();
    return () => {
      stopped = true;
      mounted.current = false;
      window.clearTimeout(timer);
      cancelStart();
    };
  }, [cancelStart, refresh, reportError]);
  const sessions = snapshot?.sessions ?? [];
  const programs = useMemo(
    () => snapshot?.programs ?? [],
    [snapshot?.programs],
  );
  const runtimes = snapshot?.runtimes ?? [];
  const templates = snapshot?.templates ?? [];
  const capabilities = snapshot?.capabilities;
  const liveSessions = useMemo(
    () =>
      snapshot?.sessions.filter((session) => session.status === "running") ??
      [],
    [snapshot?.sessions],
  );
  const targetSession = sessions.find(
    (session) =>
      session.id === sessionId && session.accountId === targetAccountId,
  );
  const selectGatherField = (fieldId: string) =>
    setGatherSelections((current) => ({
      ...current,
      [targetAccountId]: fieldId,
    }));
  const focusRecordedTravel = useCallback(
    (heading: HTMLHeadingElement | null) => {
      if (heading && routingFocusAccount.current === targetAccountId) {
        routingFocusAccount.current = null;
        focusedRoutingHeading.current = heading;
        heading.focus();
      }
    },
    [targetAccountId],
  );
  const accountSessions = liveSessions.filter(
    (session) => session.accountId === targetAccountId,
  );
  const selectedClientUnavailable = pinnedClientUnavailable(
    sessions,
    targetAccountId,
    sessionId,
  );
  const savedDataIssue = snapshot?.migrationErrors?.find(
    (issue) =>
      (issue.kind === "accountSetup" && issue.accountId === targetAccountId) ||
      (issue.kind === "profile" && issue.accountId === targetAccountId),
  );
  const storedSettings = snapshot?.accountSettings?.[targetAccountId];
  const accountSettings = useMemo(
    () => accountSettingsOrUndefined(storedSettings),
    [storedSettings],
  );
  const savedProfile =
    snapshot?.profiles?.[targetAccountId] ??
    profileDefaults.get(targetAccountId) ??
    defaultProfile;
  const profileDraft = profileDrafts.get(targetAccountId);
  const profileDirty = !!profileDraft;
  const profileSource = profileDraft?.value ?? savedProfile;
  const profile = useMemo(
    () => applyAccountSettings(profileSource, accountSettings),
    [profileSource, accountSettings],
  );
  const planterGatherGap = useMemo(
    () =>
      page === "planters" &&
      !profile.automaticNavigation &&
      profile.planters.some((job) => !job.builtin)
        ? recordedTravelSetup(profile, programs, targetAccountId)
            .missingTravel[0]
        : undefined,
    [page, profile, programs, targetAccountId],
  );
  const getScheduleBaseline = () =>
    profileDraft?.baseline ?? scheduleBaseline(savedProfile);
  const editProfile = (next: BssProfile) => {
    if (!targetAccountId || !snapshot) return;
    const value = applyAccountSettings(next, accountSettings);
    setProfileDrafts((current) =>
      new Map(current).set(targetAccountId, {
        value,
        // Keep the original timers through polling and account switches so a
        // save can distinguish explicit reschedules from runtime completions.
        baseline:
          current.get(targetAccountId)?.baseline ??
          scheduleBaseline(savedProfile),
      }),
    );
  };
  const clearProfileDraft = useCallback((account: string) => {
    setProfileDrafts((current) => {
      if (!current.has(account)) return current;
      const next = new Map(current);
      next.delete(account);
      return next;
    });
  }, []);
  const commitProfile = useCallback(
    (account: string, saved: BssProfile) => {
      profileRevision.current += 1;
      setSnapshot((current) =>
        current
          ? { ...current, profiles: { ...current.profiles, [account]: saved } }
          : current,
      );
      clearProfileDraft(account);
    },
    [clearProfileDraft],
  );
  const commitAccountSettings = (
    account: string,
    saved: BssAccountSettings,
  ) => {
    const previous =
      accountSettingsOrUndefined(snapshot?.accountSettings?.[account]) ?? saved;
    // Match native legacy geometry migration: keep the distance before
    // applying new movement settings, even to an unsaved account default.
    const calibrate = (value: BssProfile) =>
      applyAccountSettings(applyAccountSettings(value, previous), saved);
    if (!snapshot?.profiles?.[account]) {
      setProfileDefaults((current) =>
        new Map(current).set(
          account,
          calibrate(current.get(account) ?? defaultProfile),
        ),
      );
    }
    setProfileDrafts((current) => {
      const draft = current.get(account);
      if (!draft) return current;
      const value = calibrate(draft.value);
      return value === draft.value
        ? current
        : new Map(current).set(account, { ...draft, value });
    });
    profileRevision.current += 1;
    setSnapshot((current) => {
      if (!current) return current;
      const stored = current.profiles?.[account];
      return {
        ...current,
        profiles: stored
          ? { ...current.profiles, [account]: calibrate(stored) }
          : current.profiles,
        accountSettings: { ...current.accountSettings, [account]: saved },
      };
    });
  };
  const profileEditingDisabled =
    loading || !snapshot || busy || profileTransferBusy || !targetAccountId;
  const firstGatherField = profile.fieldRotation?.[0] ?? profile;
  const editingPlanter =
    planterEditor?.accountId === targetAccountId
      ? profile.planters.find((job) => job.id === planterEditor.id)
      : undefined;
  const navigation = accountSettings?.navigation;
  const navigationInfo: NavigationRouteContext | undefined = navigation && {
    enabled: navigation.enabled,
    hiveSlot: navigation.preferredHiveSlot,
    beeCount: navigation.beeCount,
    moveMethod: navigation.moveMethod ?? "walk",
    fastPineReturn: navigation.fastPineReturn,
    moveSpeed: accountSettings.moveSpeed,
    keyDelayMs: accountSettings.keyDelayMs,
  };
  const detourAccountIssue = savedDataIssue
    ? "Resolve this account’s saved Game setup or profile first."
    : !accountSettings
      ? "Save this account’s Game setup first."
      : undefined;
  const openGameRouting = () => openWorkspaceSettings("navigation");
  const openGatherRouting = (fieldId: string) => {
    routingFocusAccount.current = targetAccountId;
    selectGatherField(fieldId);
    openGameRouting();
  };
  const openPlanterEditor = (id: string, opener: HTMLButtonElement) =>
    setPlanterEditor({ id, accountId: targetAccountId, opener });
  const closePlanterEditor = () => setPlanterEditor(undefined);
  const restorePlanterFocus = useCallback(() => {
    const heading = planterHeading.current;
    if (
      !planterEditor ||
      selectedClient.current.accountId !== planterEditor.accountId ||
      !heading?.isConnected
    )
      return;
    // The opener may have been renamed, removed, or disabled by this draft.
    const { opener } = planterEditor;
    if (opener.isConnected && !opener.disabled) opener.focus();
    if (document.activeElement !== opener) heading.focus();
  }, [planterEditor]);
  const changePlanters = (planters: PlanterSchedule[]) => {
    if (editingPlanter && !planters.some((job) => job.id === editingPlanter.id))
      closePlanterEditor();
    editProfile({ ...profile, planters });
  };
  const addPlanter = (
    opener: HTMLButtonElement,
    rotation?: PlanterRotation,
  ) => {
    const planters = profile.planters;
    const lane =
      rotation?.lane ??
      planterLanes(planters).findIndex((lane) => !lane.length) + 1;
    if (!lane || (rotation && !rotationFits(planters, "", rotation))) return;
    const track = newPlanterTrack(firstGatherField.field, lane - 1);
    if (rotation) {
      const nextDueAt = nextRotationVisit(rotation, Date.now());
      if (nextDueAt === undefined) return;
      track.rotation = rotation;
      track.nextDueAt = nextDueAt;
    }
    changePlanters([...planters, track]);
    openPlanterEditor(track.id, opener);
  };

  const launchTarget = launchTargets[targetAccountId] ?? "";
  const targetAccount = accounts.find(
    (account) => account.id === targetAccountId,
  );
  const logQuery = logSearch.trim().toLowerCase();
  const visibleLogs = (snapshot?.logs ?? []).filter(
    (log) =>
      (logLevel === "all" ||
        (log.level ?? "info").toLowerCase() === logLevel) &&
      (logScope === "all" || log.accountId === targetAccountId) &&
      (!logQuery ||
        log.task?.toLowerCase().includes(logQuery) ||
        log.message.toLowerCase().includes(logQuery)),
  );
  const recording = snapshot?.recording != null;
  const recordingRuntime = runtimes.find(
    (runtime) => runtime.id === snapshot?.recording,
  );
  const recordingActions = recordingRuntime?.recordingActions;
  const inputReady = canUse(capabilities?.input);
  const captureReady = canUse(capabilities?.capture);
  const pendingAccount = useRef(targetAccountId);
  useEffect(() => {
    const previousAccount = pendingAccount.current;
    if (previousAccount === targetAccountId) return;
    pendingAccount.current = targetAccountId;
    if (pendingStart.current?.selectionAccountId === previousAccount)
      cancelStart();
    setNotice("");
    setPlanterEditor(undefined);
    setDiscardAccount(undefined);
  }, [targetAccountId, cancelStart]);
  const activeRuntimes = runtimes.filter(
    (runtime) => runtime.state === "running" || runtime.state === "paused",
  );
  const targetRuntime = activeRuntimes.find(
    (runtime) =>
      runtime.accountId === targetAccountId && runtime.sessionId === sessionId,
  );
  const anotherRunning = activeRuntimes.some(
    (runtime) =>
      runtime.id !== targetRuntime?.id && runtime.state === "running",
  );
  useEffect(() => {
    if (recordingRuntime?.accountId === targetAccountId) {
      if (recordingRuntime.sessionId !== sessionId)
        pinClient(targetAccountId, recordingRuntime.sessionId);
      return;
    }
    // Keep an existing pin when its process exits. Replacing it implicitly
    // could start another client while the user is still reviewing this one.
    if (
      !targetAccountId ||
      sessionId ||
      pendingStart.current?.selectionAccountId === targetAccountId
    )
      return;
    const first = liveSessions.find(
      (session) => session.accountId === targetAccountId,
    );
    if (first) pinClient(targetAccountId, first.id);
  }, [liveSessions, targetAccountId, sessionId, recordingRuntime, pinClient]);
  const runOperation = useCallback(
    async (operation?: () => Promise<unknown>, signal?: AbortSignal) => {
      if (operationActive.current) return;
      operationActive.current = true;
      setBusy(true);
      setError("");
      setNotice("");
      try {
        await operation?.();
        if (!signal?.aborted) await refresh();
      } catch (failure) {
        if (!signal?.aborted) reportError(failure);
      } finally {
        operationActive.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [refresh, reportError],
  );
  const perform = (args: MacroCommand) =>
    runOperation(() => macroCommand(args));
  const schedule = (
    args: MacroCommand,
    beforeStart?: () => Promise<BssProfile | undefined>,
  ) => {
    const resuming =
      args.action === "resume"
        ? runtimes.find((runtime) => runtime.id === args.contextId)
        : undefined;
    if (args.action === "resume" && !resuming)
      return Promise.resolve(
        setError("This macro runtime is no longer available."),
      );
    if (resuming && resuming.state !== "paused")
      return Promise.resolve(setError("Only a paused macro can be resumed."));
    const starting = ["start", "startBss", "recordStart"].includes(args.action);
    const requestedAccountId =
      resuming?.accountId ?? args.accountId ?? targetAccountId;
    const requestedSessionId =
      resuming?.sessionId ?? (args.sessionId || sessionId || undefined);
    if (
      (resuming && !requestedSessionId) ||
      pinnedClientUnavailable(
        latestSessions.current,
        requestedAccountId,
        requestedSessionId,
      )
    )
      return Promise.resolve(setError(unavailableClientMessage));
    if (
      (starting || resuming) &&
      (recording ||
        runtimes.some(
          (runtime) =>
            runtime.state === "running" && runtime.id !== resuming?.id,
        ))
    )
      return Promise.resolve(
        setError("Pause the other running macro before starting this client."),
      );
    if (profileTransferActive.current) return Promise.resolve();
    if (args.action === "startBss") {
      if (!accountSettings)
        return Promise.resolve(
          setError(
            "Complete game setup for this account before starting Gather.",
          ),
        );
      if (profile.automaticNavigation && !captureReady)
        return Promise.resolve(
          setError("Allow screen capture before starting automatic travel."),
        );
      const jobs = [...profile.planters, ...(profile.collections ?? [])];
      if (
        jobs.some(
          (job) =>
            job.enabled && !!job.builtin !== !!profile.automaticNavigation,
        )
      ) {
        return Promise.resolve(
          setError(
            profile.automaticNavigation
              ? "Automatic travel cannot run recorded jobs. Disable them or use recorded travel mode."
              : "Built-in planter and collection paths need automatic travel. Change travel mode in Game settings or disable those jobs.",
          ),
        );
      }
      const enabledPlanters = profile.planters.filter(({ enabled }) => enabled);
      const gatherGap =
        !profile.automaticNavigation && enabledPlanters.length
          ? recordedTravelSetup(profile, programs, requestedAccountId)
              .missingTravel[0]
          : undefined;
      for (const job of enabledPlanters) {
        const issue =
          planterSetupIssue(job, programs, templates, requestedAccountId) ??
          planterTravelIssue(job, !!profile.automaticNavigation, gatherGap);
        if (issue)
          return Promise.resolve(
            setError(`Planters · ${job.name || job.field}: ${issue}`),
          );
      }
    }
    const controller = new AbortController();
    const start = async () => {
      const pending: PendingStart = {
        controller,
        selectionAccountId: targetAccountId,
      };
      pendingStart.current = pending;
      let pinnedSessionId = requestedSessionId;
      const canContinue = () => {
        if (
          controller.signal.aborted ||
          !mounted.current ||
          selectedClient.current.accountId !== targetAccountId
        )
          return false;
        if (
          starting &&
          (selectedClient.current.accountId !== requestedAccountId ||
            (pinnedSessionId &&
              selectedClient.current.sessionId !== pinnedSessionId))
        )
          throw new Error(
            "The selected account or client changed. Start again with the intended client.",
          );
        if (
          pinnedClientUnavailable(
            latestSessions.current,
            requestedAccountId,
            pinnedSessionId,
          )
        )
          throw new Error(unavailableClientMessage);
        return true;
      };
      try {
        if (beforeStart) setStartPhase("savingProfile");
        const committed = beforeStart ? await beforeStart() : undefined;
        if (!canContinue()) return;
        // Saving consumes explicit timer edits. The eventual launch
        // must merge later completions against that committed base.
        let preparedArgs: MacroCommand =
          args.action === "startBss" && committed
            ? {
                ...args,
                profile: committed,
                profileBase: scheduleBaseline(committed),
              }
            : { ...args };
        preparedArgs = {
          ...preparedArgs,
          accountId: requestedAccountId,
          sessionId: requestedSessionId,
        };
        let preparedClient: NativeSession | undefined;
        if (starting) {
          if (!requestedAccountId)
            throw new Error("Select an account in Accounts first.");
          setStartPhase("preparing");
          setPreparationProgress(null);
          setPreparationStartedAt(Date.now());
          pending.preparingAccountId = requestedAccountId;
          const client = await macroCommand<NativeSession>({
            action: "prepareClient",
            accountId: requestedAccountId,
            sessionId: requestedSessionId,
            program: {
              input:
                launchTarget.trim() ||
                (args.action === "startBss"
                  ? "1537690962"
                  : String(targetSession?.placeId || "1537690962")),
              bss: args.action === "startBss",
              client: targetSession ? clientPin(targetSession) : undefined,
            },
          }).finally(() => {
            pending.preparingAccountId = undefined;
          });
          if (!canContinue()) return;
          if (
            client.accountId !== requestedAccountId ||
            (pinnedSessionId && client.id !== pinnedSessionId)
          )
            throw new Error(
              "Client preparation returned a different account or client. Start again.",
            );
          preparedClient = client;
          pinnedSessionId = client.id;
          selectedClient.current = {
            accountId: requestedAccountId,
            sessionId: client.id,
          };
          pinClient(requestedAccountId, client.id);
          setStartPhase("refreshingClient");
          await refresh();
          if (!canContinue()) return;
          preparedArgs = {
            ...preparedArgs,
            sessionId: client.id,
            accountId: requestedAccountId,
          };
        }
        setStartPhase("readingPreferences");
        const saved = await macroCommand({ action: "getPreferences" });
        if (!canContinue()) return;
        const preferences = readMacroPreferences(saved);
        if (preferences.startDelaySeconds) setStartPhase("countdown");
        for (
          let seconds = preferences.startDelaySeconds;
          seconds > 0;
          seconds--
        ) {
          setCountdown(seconds);
          await countdownDelay(controller.signal);
          if (!canContinue()) return;
        }
        setCountdown(null);
        setStartPhase("focusing");
        const focused = await macroCommand<{
          accountId: string;
          sessionId: string;
          contextId: number;
        }>({
          action: "focusClient",
          accountId: preparedArgs.accountId,
          sessionId: preparedArgs.sessionId,
          contextId: preparedArgs.contextId,
          program: preparedClient
            ? { client: clientPin(preparedClient) }
            : undefined,
        });
        if (!canContinue()) return;
        if (
          focused.accountId !== requestedAccountId ||
          focused.sessionId !== pinnedSessionId ||
          !Number.isSafeInteger(focused.contextId) ||
          focused.contextId <= 0 ||
          (resuming && focused.contextId !== resuming.id)
        )
          throw new Error(
            "The focused Roblox client changed. Start again with the intended client.",
          );
        preparedArgs = {
          ...preparedArgs,
          contextId: focused.contextId,
        };
        // Stop can withdraw pending dispatch, not an input command already sent.
        pendingStart.current = null;
        setStartPhase("submitting");
        await macroCommand(preparedArgs);
      } catch (failure) {
        if (selectedClient.current.accountId === targetAccountId) throw failure;
      } finally {
        // Don't allow another preparation until the account-scoped cancel settles.
        if (pending.preparationCancellation)
          await pending.preparationCancellation;
        if (pendingStart.current === pending) pendingStart.current = null;
        if (mounted.current) {
          setCountdown(null);
          setStartPhase(null);
        }
      }
    };
    return runOperation(start, controller.signal);
  };
  const emergencyStop = async () => {
    cancelStart("emergency");
    try {
      await macroCommand({ action: "emergencyStop" });
      await refresh();
    } catch (failure) {
      reportError(failure);
    }
  };
  const selectProgram = (id: string) => {
    setSelectedProgramId(id);
    const program = programs.find((current) => current.id === id);
    if (program) setDraft(structuredClone(program));
  };
  const persistProfile = async () => {
    if (setupActive.current) return;
    if (savedDataIssue)
      throw new Error("Saved settings need review before saving this profile.");
    const saved = await macroCommand<BssProfile>({
      action: "saveProfile",
      accountId: targetAccountId,
      profile,
      profileBase: getScheduleBaseline(),
    });
    if (!mounted.current) return;
    commitProfile(targetAccountId, saved);
    return saved;
  };
  const saveSelectedProfile = () =>
    runOperation(async () => {
      const selected = () =>
        mounted.current && selectedClient.current.accountId === targetAccountId;
      try {
        const saved = await persistProfile();
        if (saved && selected()) setNotice("Account profile saved.");
      } catch (failure) {
        if (selected()) throw failure;
      }
    });
  const saveProgram = () =>
    setupActive.current
      ? Promise.resolve()
      : runOperation(async () => {
          const saved = await macroApi.save(draft);
          if (mounted.current) {
            setDraft(saved);
            setSelectedProgramId(saved.id);
            setNotice("Macro saved.");
          }
        });
  const importProgram = async (file: File) =>
    setupActive.current
      ? Promise.resolve()
      : runOperation(async () => {
          const saved = await macroApi.save(await readMacroFile(file));
          if (mounted.current) {
            setDraft(saved);
            setSelectedProgramId(saved.id);
            setPage("universal");
            setNotice("Macro imported. Review the sequence before playback.");
          }
        });
  const stopRecording = () =>
    runOperation(async () => {
      const recorded = await macroApi.recordStop();
      if (mounted.current) {
        setDraft(recorded);
        setSelectedProgramId(recorded.id);
        setPage("universal");
        setNotice("Recording captured. Review the actions and save the macro.");
      }
    });
  const toolsPage = isMacroToolsPage(page);
  const latestRuntime =
    targetRuntime ??
    runtimes.find(
      (runtime) =>
        runtime.accountId === targetAccountId &&
        runtime.sessionId === sessionId,
    );
  const needsSetup =
    workflow !== "universal" &&
    targetRuntime?.state !== "paused" &&
    !accountSettings?.navigation;
  const needsCapture =
    workflow !== "universal" && profile.automaticNavigation && !captureReady;
  const canCancelStart =
    startPhase !== null &&
    startPhase !== "submitting" &&
    startPhase !== "canceling";
  const startStatus =
    startPhase === "preparing"
      ? preparationProgress?.phase === "waitingForLog"
        ? "Waiting for launch log"
        : preparationProgress?.phase === "waitingForJoin"
          ? "Joining game"
          : preparationProgress?.phase === "verifyingAccount"
            ? "Confirming account"
            : "Connecting client"
      : startPhase === "countdown"
        ? `Starting in ${countdown}`
        : startPhase && startPhaseLabels[startPhase];
  const statusLabel =
    startStatus ??
    (recording
      ? "Recording"
      : latestRuntime?.state === "error"
        ? "Stopped · needs attention"
        : targetRuntime?.state === "running"
          ? targetRuntime.task || "Running"
          : targetRuntime?.state === "paused"
            ? "Paused"
            : latestRuntime?.state === "completed"
              ? "Completed"
              : !targetAccountId
                ? "Choose an account"
                : selectedClientUnavailable
                  ? "Client unavailable"
                  : needsSetup
                    ? "Setup required"
                    : !inputReady
                      ? "Permissions required"
                      : needsCapture
                        ? "Screen capture required"
                        : "Ready");
  const canStart =
    (workflow === "universal" || !savedDataIssue) &&
    !needsSetup &&
    !needsCapture &&
    !loading &&
    !busy &&
    !profileTransferBusy &&
    !recording &&
    !!targetAccountId &&
    !selectedClientUnavailable &&
    inputReady &&
    !anotherRunning &&
    targetRuntime?.state !== "running" &&
    (targetRuntime?.state === "paused" ||
      workflow !== "universal" ||
      !!selectedProgramId);
  const startSelected = () =>
    targetRuntime?.state === "paused"
      ? schedule({ action: "resume", contextId: targetRuntime.id })
      : workflow === "universal"
        ? schedule({ action: "start", programId: selectedProgramId })
        : schedule(
            {
              action: "startBss",
              profile,
              profileBase: getScheduleBaseline(),
            },
            persistProfile,
          );
  const [workspaceTitle, workspaceDescription] =
    page === "settings"
      ? settingsGuidance[settingsSection]
      : pageGuidance[page];
  const workspaceShortcut =
    page === "collect" ||
    page === "planters" ||
    (page === "settings" && settingsSection === "priority")
      ? {
          label: "Open detour preview",
          onClick: () => openWorkspaceSettings("detourPreview"),
          Icon: ArrowUpRight,
        }
      : page === "settings" && settingsSection === "detourPreview"
        ? {
            label: "Open task order",
            onClick: () => openWorkspaceSettings("priority"),
            Icon: ArrowUpRight,
          }
        : page === "vision"
          ? {
              label: "Capture preferences",
              onClick: () => openWorkspaceSettings("macroCapture"),
              Icon: ScanEye,
            }
          : page === "dashboard" || page === "logs"
            ? {
                label: page === "dashboard" ? "Activity log" : "Back to status",
                onClick: () =>
                  openWorkspacePage(
                    page === "dashboard" ? "logs" : "dashboard",
                  ),
                Icon: ScrollText,
              }
            : null;
  const workspaceIntro = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-60">
        <h2
          ref={workspaceHeading}
          tabIndex={-1}
          className="w-fit rounded-sm text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          {workspaceTitle}
        </h2>
        <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-text-secondary)]">
          {workspaceDescription}
        </p>
      </div>
      {workspaceShortcut && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={workspaceShortcut.onClick}
        >
          <workspaceShortcut.Icon
            size={14}
            className="mr-1.5"
            aria-hidden="true"
          />
          {workspaceShortcut.label}
        </Button>
      )}
    </div>
  );
  return (
    <div className="@container flex h-full min-h-0 flex-col text-[var(--color-text-primary)]">
      <div className="shrink-0 border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Bot
              size={20}
              className="text-[var(--accent-color-text)]"
              aria-hidden="true"
            />
            <h1
              ref={macroHeading}
              tabIndex={-1}
              className="text-base font-semibold tracking-tight"
            >
              Macro
            </h1>
            {profileDirty && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-2xs font-medium text-[var(--color-text-secondary)]">
                Unsaved profile
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {profileDirty && (
              <Button
                type="button"
                aria-label="Discard profile changes"
                size="sm"
                variant="ghost"
                disabled={profileEditingDisabled}
                onClick={() => setDiscardAccount(targetAccountId)}
              >
                Discard
              </Button>
            )}
            {(profileDirty || workflow === "bss" || page === "settings") && (
              <Button
                type="button"
                aria-label={profileDirty ? "Save changes" : "Save profile"}
                title="Save the selected account’s Gather, Collect, Planters and task order profile"
                size="sm"
                variant={profileDirty ? "default" : "outline"}
                disabled={profileEditingDisabled || !!savedDataIssue}
                onClick={(event) => {
                  // The Tools action is disabled while saving, then removed
                  // on success. Keep focus in Macro before that happens.
                  if (
                    toolsPage &&
                    document.activeElement === event.currentTarget
                  )
                    macroHeading.current?.focus({ preventScroll: true });
                  void saveSelectedProfile();
                }}
              >
                <Save size={14} className="mr-1.5" aria-hidden="true" />
                {profileDirty ? "Save changes" : "Save profile"}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-red-500/45 bg-red-500/10 hover:bg-red-500/20"
              title={`Emergency stop · ${capabilities?.emergencyHotkey ?? "Ctrl+Shift+F12"}`}
              onClick={() => void emergencyStop()}
            >
              <ShieldAlert
                size={15}
                className="mr-1.5 text-red-500"
                aria-hidden="true"
              />
              Emergency stop
            </Button>
          </div>
        </header>
        <MacroWorkspaceNavigation page={page} onChange={setPage} />
      </div>
      <div
        ref={workspaceScroll}
        role="region"
        aria-label="Macro workspace"
        className="min-h-0 flex-1 overflow-y-auto styled-scrollbar p-3 sm:p-4"
      >
        <div className="mx-auto max-w-6xl space-y-3">
          {capabilities?.permissionRequired?.length ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 rounded-[var(--control-radius)] border border-amber-500/20 bg-amber-500/5 px-3 py-2"
            >
              <ShieldCheck size={16} className="shrink-0 text-amber-500" />
              <p className="min-w-40 flex-1 text-xs">
                Permissions: {capabilities.permissionRequired.join(" · ")}
              </p>
              <Help label="permissions">
                Enable Sentra in system settings, then return here.
                {capabilities.platform === "macos" && (
                  <p className="mt-2">
                    For app control on macOS 27.3 or later, allow Sentra to
                    control Roblox in System &amp; App Protection Override.
                    Older macOS versions use Accessibility.
                  </p>
                )}
              </Help>
              <Button
                size="sm"
                variant="outline"
                aria-label="Request permissions"
                className="h-7 px-2 text-xs"
                disabled={busy}
                onClick={() =>
                  void runOperation(async () => {
                    await macroCommand({ action: "requestPermissions" });
                    setNotice(
                      "Grant the missing permission, then return here.",
                    );
                  })
                }
              >
                Allow <ArrowUpRight size={14} className="ml-1.5" />
              </Button>
            </div>
          ) : null}
          {savedDataIssue && !error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-[var(--control-radius)] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs"
            >
              <span className="flex-1">
                Saved {savedDataIssue.kind === "profile" ? "profile" : "setup"}{" "}
                needs review.
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  openWorkspaceSettings(
                    savedDataIssue.kind === "profile" ? "profiles" : "game",
                  )
                }
              >
                Review
              </Button>
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="p-3 border border-red-500/30 bg-red-500/10 rounded-[var(--control-radius)] text-sm flex items-start gap-3"
            >
              <span className="flex-1">{error}</span>
              <button
                aria-label="Dismiss macro error"
                onClick={() => setError("")}
              >
                ×
              </button>
            </div>
          )}
          {notice && (
            <p
              role="status"
              className="text-xs text-[var(--accent-color-text)]"
            >
              {notice}
            </p>
          )}
          {countdown !== null && (
            <div
              role="status"
              className="p-4 border border-[var(--accent-color)] rounded-[var(--control-radius)] bg-[var(--color-surface-hover)] flex gap-3 items-center"
            >
              <span className="text-2xl font-semibold tabular-nums">
                {countdown}
              </span>
              <span className="text-sm flex-1">
                Starting… Keep Roblox focused.
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void cancelStart()}
              >
                Cancel countdown
              </Button>
            </div>
          )}
          {(startPhase === "preparing" ||
            (startPhase === "refreshingClient" &&
              preparationProgress?.phase === "ready")) && (
            <ClientPreparation
              progress={preparationProgress}
              startedAt={preparationStartedAt}
              onCancel={() => void cancelStart()}
            />
          )}
          {loading && (
            <p className="text-sm text-[var(--color-text-muted)] py-6">
              Loading native macro engine…
            </p>
          )}
          {!loading && page !== "settings" && workspaceIntro}
          {!loading && page === "dashboard" && (
            <div className="animate-panel-in space-y-5">
              <Panel
                title="Clients"
                description="Macro checks its own client while running and stops input if Roblox closes or loses focus."
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                    <span
                      className={`h-2 w-2 rounded-full ${activeRuntimes.length ? "bg-emerald-400" : "bg-[var(--color-text-muted)]"}`}
                    />
                    {activeRuntimes.length} active{" "}
                    {activeRuntimes.length === 1 ? "macro" : "macros"}
                  </span>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={
                        !activeRuntimes.some(
                          (runtime) => runtime.state === "running",
                        ) || busy
                      }
                      onClick={() =>
                        void perform({ action: "pause", all: true })
                      }
                    >
                      <Pause size={13} className="mr-1.5" />
                      Pause
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!activeRuntimes.length || busy}
                      onClick={() =>
                        void perform({ action: "stop", all: true })
                      }
                    >
                      <Square size={13} className="mr-1.5" />
                      Stop all
                    </Button>
                  </div>
                </div>
                {!runtimes.length && (
                  <div className="flex items-center justify-center gap-2 rounded-[var(--control-radius)] border border-dashed border-[var(--color-border)] bg-[var(--color-surface-muted)] px-4 py-6 text-center">
                    <Activity
                      size={18}
                      strokeWidth={1.3}
                      className="text-[var(--color-text-muted)]"
                    />
                    <p className="text-xs text-[var(--color-text-muted)]">
                      No active macros
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                  {runtimes.map((runtime) => {
                    const session = sessions.find(
                      (current) => current.id === runtime.sessionId,
                    );
                    const account = accounts.find(
                      (current) => current.id === runtime.accountId,
                    );
                    const program = programs.find(
                      (current) => current.id === runtime.programId,
                    );
                    const statusAvailable = runtime.statusAvailable !== false;
                    const progress =
                      statusAvailable && program?.actions.length
                        ? Math.min(
                            100,
                            ((runtime.actionIndex +
                              (runtime.state === "completed" ? 1 : 0)) /
                              program.actions.length) *
                              100,
                          )
                        : null;
                    const statusColor =
                      runtime.state === "running"
                        ? "text-emerald-400 bg-emerald-500/10"
                        : runtime.state === "error"
                          ? "text-red-400 bg-red-500/10"
                          : runtime.state === "paused"
                            ? "text-amber-500 bg-amber-500/10"
                            : "text-[var(--color-text-muted)] bg-[var(--color-surface-hover)]";
                    return (
                      <article
                        key={runtime.id}
                        className="overflow-hidden rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] shadow-[var(--hairline-top)]"
                      >
                        <div className="p-3 space-y-3">
                          <div className="flex gap-3 items-center">
                            {account?.avatarUrl && !privacyMode ? (
                              <img
                                loading="lazy"
                                decoding="async"
                                src={account.avatarUrl}
                                alt=""
                                className="w-10 h-10 rounded-xl"
                              />
                            ) : (
                              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--color-surface-hover)] text-[var(--accent-color-text)]">
                                <Bot size={20} />
                              </div>
                            )}
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold truncate">
                                {privacyMode
                                  ? "Roblox account"
                                  : (session?.username ??
                                    account?.username ??
                                    "Client")}
                              </p>
                              <p className="mt-0.5 text-xs text-[var(--color-text-muted)] truncate">
                                {program?.name ??
                                  runtime.task ??
                                  "Macro sequence"}
                              </p>
                            </div>
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-3xs font-medium capitalize ${statusColor}`}
                            >
                              <span
                                className={`h-1 w-1 rounded-full bg-current ${runtime.state === "running" ? "animate-pulse" : ""}`}
                              />
                              {runtime.state}
                            </span>
                          </div>
                          {progress !== null && (
                            <div
                              className="h-1 overflow-hidden rounded-full bg-[var(--color-surface-hover)]"
                              role="progressbar"
                              aria-label="Macro progress"
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={Math.round(progress)}
                            >
                              <div
                                className="h-full rounded-full bg-[var(--accent-color)] shadow-[0_0_8px_var(--accent-color-glow)] transition-[width] duration-500 ease-[var(--ease-out-expo)]"
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                          )}
                          <dl className="grid grid-cols-3 gap-2">
                            <Metric
                              label="Runtime"
                              value={
                                statusAvailable
                                  ? elapsed(runtime.elapsedMs)
                                  : "—"
                              }
                            />
                            <Metric
                              label="Loop"
                              value={statusAvailable ? runtime.loop : "—"}
                            />
                            <Metric
                              label="Action"
                              value={
                                statusAvailable ? runtime.actionIndex + 1 : "—"
                              }
                            />
                          </dl>
                          {runtime.accountId === targetAccountId && (
                            <dl className="grid grid-cols-3 gap-2">
                              <Metric
                                label="Field"
                                value={firstGatherField.field}
                              />
                              <Metric
                                label="Travel"
                                value={
                                  profile.automaticNavigation
                                    ? "Auto Hive"
                                    : "Recorded"
                                }
                              />
                              <Metric
                                label="Routines"
                                value={`${(profile.collections ?? []).filter((c) => c.enabled).length} collect · ${profile.planters.filter((p) => p.enabled).length} planters`}
                              />
                            </dl>
                          )}
                          {runtime.task && (
                            <div
                              aria-label="Active navigation stage"
                              className="flex flex-wrap items-center gap-1 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5"
                            >
                              {(
                                [
                                  ["Reset", /reset/i],
                                  ["Claim hive", /hive/i],
                                  ["Travel", /travell|collect|planter/i],
                                  ["Gather", /gather/i],
                                  ["Return", /return/i],
                                  ["Convert", /convert/i],
                                ] as const
                              ).map(([stepLabel, pattern]) => {
                                const current = pattern.test(
                                  runtime.task ?? "",
                                );
                                return (
                                  <span
                                    key={stepLabel}
                                    className={`rounded px-1.5 py-0.5 text-3xs font-medium ${current ? "animate-pop-in bg-[var(--accent-color)]/15 text-[var(--accent-color-text)] ring-1 ring-[var(--accent-color)]/35" : "text-[var(--color-text-muted)]"}`}
                                  >
                                    {stepLabel}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                          {runtime.error && (
                            <p className="text-xs leading-relaxed text-red-400">
                              {runtime.error}
                            </p>
                          )}
                          <details className="text-xs text-[var(--color-text-muted)]">
                            <summary className="cursor-pointer">
                              Details
                            </summary>
                            {!statusAvailable ? (
                              <p className="mt-2">Status unavailable</p>
                            ) : (
                              <p className="mt-2">
                                PID{" "}
                                {runtime.target?.pid ??
                                  session?.process.pid ??
                                  "Unavailable"}{" "}
                                ·{" "}
                                {runtime.target?.focused
                                  ? "Focused"
                                  : runtime.target?.minimized
                                    ? "Minimized"
                                    : "Unfocused"}{" "}
                                · {runtime.heldKeys ?? 0} held keys ·{" "}
                                {runtime.heldButtons ?? 0} held buttons
                              </p>
                            )}
                          </details>
                        </div>
                        <div className="flex flex-wrap gap-1 border-t border-[var(--color-border)] px-3 py-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy || runtime.state !== "running"}
                            onClick={() =>
                              void perform({
                                action: "pause",
                                contextId: runtime.id,
                              })
                            }
                          >
                            <Pause size={13} className="mr-1.5" />
                            Pause
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={
                              busy ||
                              profileTransferBusy ||
                              recording ||
                              session?.accountId !== runtime.accountId ||
                              session.status !== "running" ||
                              runtimes.some(
                                (other) =>
                                  other.id !== runtime.id &&
                                  other.state === "running",
                              ) ||
                              runtime.state !== "paused"
                            }
                            onClick={() =>
                              void schedule({
                                action: "resume",
                                contextId: runtime.id,
                                accountId: runtime.accountId,
                                sessionId: runtime.sessionId,
                              })
                            }
                          >
                            <Play size={13} className="mr-1.5" />
                            Resume
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={
                              busy ||
                              !["running", "paused"].includes(runtime.state)
                            }
                            onClick={() =>
                              void perform({
                                action: "stop",
                                contextId: runtime.id,
                              })
                            }
                          >
                            <Square size={13} className="mr-1.5" />
                            Stop
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="ml-auto"
                            disabled={busy}
                            onClick={() =>
                              void perform({
                                action: "release",
                                contextId: runtime.id,
                              })
                            }
                          >
                            Release keys
                          </Button>
                          <Button
                            size="iconSm"
                            variant="ghost"
                            title="Remove from status"
                            aria-label="Remove from status"
                            disabled={
                              busy ||
                              ["running", "paused", "recording"].includes(
                                runtime.state,
                              ) ||
                              snapshot?.recording === runtime.id
                            }
                            onClick={() =>
                              void perform({
                                action: "closeContext",
                                contextId: runtime.id,
                              })
                            }
                          >
                            <Trash2 size={13} />
                          </Button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </Panel>
              <Panel
                title="Session telemetry"
                description="Saved travel calibration and observed events. The schedule candidate uses saved visits and task order, not live retries or safety checks."
              >
                {(() => {
                  const scheduleCandidate =
                    targetAccountId && snapshot && !detourAccountIssue
                      ? previewDetours({
                          profile: savedProfile,
                          accountId: targetAccountId,
                          programs,
                          templates,
                          automatic: !!navigationInfo?.enabled,
                          at: Date.now(),
                        }).candidate
                      : null;
                  const sessionLogs = snapshot?.logs ?? [];
                  const errorCount = sessionLogs.filter(
                    (entry) => entry.level === "error",
                  ).length;
                  const warnCount = sessionLogs.filter(
                    (entry) => entry.level === "warn",
                  ).length;
                  const infoCount = sessionLogs.filter(
                    (entry) => (entry.level ?? "info") === "info",
                  ).length;
                  return (
                    <>
                      <dl className="grid gap-2 sm:grid-cols-3">
                        <Metric
                          label="Saved schedule candidate"
                          value={
                            scheduleCandidate?.name ??
                            (!targetAccountId
                              ? "Select an account"
                              : detourAccountIssue
                                ? "Setup required"
                                : "No eligible visit due")
                          }
                        />
                        <Metric
                          label="Saved calibration"
                          value={
                            accountSettings?.navigation
                              ? `${accountSettings.moveSpeed} studs/s · ${accountSettings.navigation.moveMethod ?? "walk"} · Hive ${accountSettings.navigation.preferredHiveSlot}`
                              : "Not configured"
                          }
                        />
                        <Metric
                          label="Session health"
                          value={`${infoCount} info · ${warnCount} warnings · ${errorCount} errors`}
                        />
                      </dl>
                      {sessionLogs.length > 0 && (
                        <div className="mt-3 space-y-1.5 border-t border-[var(--color-border)] pt-3">
                          <div className="flex items-center justify-between text-2xs text-[var(--color-text-muted)]">
                            <span>Latest session events</span>
                            <button
                              type="button"
                              onClick={() => openWorkspacePage("logs")}
                              className={`rounded px-1 text-[var(--accent-color-text)] hover:underline ${macroNavFocus}`}
                            >
                              View all ({sessionLogs.length})
                            </button>
                          </div>
                          <div className="space-y-1">
                            {sessionLogs.slice(0, 4).map((entry, index) => {
                              const lvl = (entry.level ?? "info").toLowerCase();
                              const dot =
                                lvl === "error"
                                  ? "bg-red-400"
                                  : lvl === "warn"
                                    ? "bg-amber-400"
                                    : "bg-emerald-400";
                              return (
                                <div
                                  key={`${entry.timestamp ?? index}-${index}`}
                                  className="flex items-center gap-2 rounded bg-[var(--color-surface-muted)] px-2 py-1 text-2xs"
                                >
                                  <span
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`}
                                  />
                                  <span className="shrink-0 uppercase text-3xs font-medium text-[var(--color-text-secondary)]">
                                    {lvl}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate text-[var(--color-text-muted)]">
                                    {entry.message}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </Panel>
            </div>
          )}
          {!loading && page === "universal" && (
            <div className="animate-panel-in space-y-4">
              {!!snapshot?.migrationErrors?.length && (
                <Panel
                  title="Saved items need review"
                  description="Original records are retained. Import a corrected copy to repair an item."
                >
                  <ul className="space-y-2 text-xs">
                    {snapshot.migrationErrors.map((entry, index) => (
                      <li key={entry.id ?? index}>
                        <span className="font-medium">
                          {entry.name ?? entry.id ?? "Legacy macro"}
                        </span>
                        <span className="text-[var(--color-text-muted)]">
                          {" "}
                          · {entry.error}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
              <Panel
                title="Universal Macro"
                description="Record your keyboard and mouse, or edit a saved sequence."
              >
                <div className="flex flex-wrap gap-2 items-end">
                  <div className="min-w-48 flex-1">
                    <Field label="Saved macro">
                      <select
                        className={inputClass}
                        value={selectedProgramId}
                        disabled={busy}
                        onChange={(event) => selectProgram(event.target.value)}
                      >
                        <option value="">Choose a macro</option>
                        {programs.map((program) => (
                          <option key={program.id} value={program.id}>
                            {program.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setDraft(newProgram(targetAccountId || undefined));
                      setSelectedProgramId("");
                    }}
                  >
                    <Plus size={14} className="mr-1" />
                    New
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || setupBusy}
                    onClick={() => fileInput.current?.click()}
                  >
                    <Upload size={14} className="mr-1" />
                    Import
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !draft.actions.length}
                    onClick={() => {
                      try {
                        downloadMacro(draft);
                      } catch (failure) {
                        reportError(failure);
                      }
                    }}
                  >
                    <Download size={14} className="mr-1" />
                    Export
                  </Button>
                  <input
                    type="file"
                    ref={fileInput}
                    accept="application/json,.json"
                    className="hidden"
                    aria-label="Import macro JSON"
                    disabled={setupBusy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void importProgram(file);
                      event.target.value = "";
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={recording ? "destructive" : "outline"}
                    disabled={
                      busy ||
                      (!recording &&
                        (profileTransferBusy ||
                          !targetAccountId ||
                          selectedClientUnavailable ||
                          !!targetRuntime ||
                          anotherRunning ||
                          !canUse(capabilities?.recording)))
                    }
                    onClick={() =>
                      recording
                        ? void stopRecording()
                        : void schedule({ action: "recordStart", sessionId })
                    }
                  >
                    <Circle size={13} className="mr-1" />
                    {recording ? "Finish recording" : "Record client"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={
                      busy ||
                      profileTransferBusy ||
                      recording ||
                      !targetAccountId ||
                      selectedClientUnavailable ||
                      !selectedProgramId ||
                      !inputReady ||
                      !!targetRuntime ||
                      anotherRunning
                    }
                    onClick={() =>
                      void schedule({
                        action: "start",
                        sessionId,
                        programId: selectedProgramId,
                      })
                    }
                  >
                    <Play size={13} className="mr-1" />
                    Play saved macro
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      busy ||
                      setupBusy ||
                      !draft.name.trim() ||
                      !draft.actions.length
                    }
                    onClick={() => void saveProgram()}
                  >
                    Save macro
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || profileTransferBusy || !selectedProgramId}
                    onClick={() => {
                      if (profileTransferActive.current) return;
                      void runOperation(async () => {
                        await macroCommand({
                          action: "delete",
                          programId: selectedProgramId,
                        });
                        setSelectedProgramId("");
                        setDraft(newProgram(targetAccountId || undefined));
                      });
                    }}
                  >
                    <Trash2 size={13} className="mr-1" />
                    Delete
                  </Button>
                </div>
                {recording && (
                  <p
                    role="status"
                    className="text-xs text-[var(--accent-color-text)]"
                  >
                    Recording the selected client
                    {recordingActions !== undefined
                      ? ` · ${recordingActions} events`
                      : ""}
                    . Use {capabilities?.emergencyHotkey ?? "Emergency stop"} to
                    stop from Roblox.
                  </p>
                )}
                <details className="text-xs text-[var(--color-text-muted)]">
                  <summary className="cursor-pointer">
                    Account assignment
                  </summary>
                  <div className="mt-3">
                    {" "}
                    <Field label="Account assignment">
                      <select
                        className={inputClass}
                        disabled={busy}
                        value={draft.accountId ?? ""}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            accountId: event.target.value || undefined,
                          })
                        }
                      >
                        <option value="">Any account</option>
                        {accounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {privacyMode ? "Roblox account" : account.username}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                </details>
              </Panel>
              <MacroEditor
                key={draft.id}
                program={draft}
                onChange={setDraft}
                templates={templates}
                disabled={busy || recording}
              />
            </div>
          )}
          <div
            className={
              loading ||
              !["bss", "collect", "planters", "settings"].includes(page)
                ? "hidden"
                : page === "settings"
                  ? "grid gap-3 @min-[720px]:grid-cols-[176px_minmax(0,1fr)]"
                  : "space-y-3"
            }
          >
            {page === "settings" && (
              <MacroSettingsNavigation
                section={settingsSection}
                onChange={(section) => {
                  setSettingsSection(section);
                  if (section === "presets") setPresetLibraryOpened(true);
                  if (section === "macroReports") setReportingOpened(true);
                }}
              />
            )}
            <div className="min-w-0 space-y-3">
              {page === "settings" && workspaceIntro}
              <div
                hidden={
                  loading ||
                  !targetAccountId ||
                  !(
                    (["bss", "collect", "planters"].includes(page) &&
                      !accountSettings?.navigation) ||
                    (page === "settings" &&
                      ["game", "navigation", "backpack", "launch"].includes(
                        settingsSection,
                      ))
                  )
                }
              >
                <AccountSetup
                  view={
                    page !== "settings"
                      ? "all"
                      : settingsSection === "launch"
                        ? "join"
                        : settingsSection === "navigation" ||
                            settingsSection === "backpack"
                          ? "routing"
                          : "movement"
                  }
                  accountId={targetAccountId}
                  settings={accountSettings}
                  suggestedProfile={snapshot?.profiles?.[targetAccountId]}
                  disabled={
                    (busy && !setupBusy) ||
                    fileTransferBusy ||
                    presetBusy ||
                    recording ||
                    activeRuntimes.length > 0
                  }
                  onWorkingChange={reportSetupWorking}
                  onError={reportError}
                  onCommitted={commitAccountSettings}
                  onSaved={() =>
                    setNotice("Game settings saved for this account.")
                  }
                />
              </div>
              <div
                hidden={
                  page !== "settings" ||
                  !["macroMisc", "macroCapture"].includes(settingsSection)
                }
              >
                <MacroPreferencesSettings
                  active={
                    page === "settings" && settingsSection === "macroMisc"
                  }
                  view={settingsSection === "macroCapture" ? "capture" : "misc"}
                  disabled={
                    busy ||
                    fileTransferBusy ||
                    presetBusy ||
                    setupBusy ||
                    reportingBusy ||
                    preferencesBusy ||
                    recording
                  }
                  logLevel={logLevel}
                  onLogLevelChange={setLogLevel}
                  onWorkingChange={setPreferencesBusy}
                />
              </div>
              <div
                hidden={
                  page !== "settings" || settingsSection !== "macroReports"
                }
              >
                {reportingOpened && (
                  <MacroReportingSettings
                    accountId={targetAccountId}
                    deliveryStatus={snapshot?.reporting?.status}
                    disabled={
                      busy ||
                      fileTransferBusy ||
                      presetBusy ||
                      setupBusy ||
                      preferencesBusy ||
                      recording
                    }
                    onWorkingChange={setReportingBusy}
                  />
                )}
              </div>
              {page === "settings" && settingsSection === "macroHotkeys" && (
                <Panel title="Hotkeys">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] px-3 py-2 text-xs">
                    <span>Emergency stop</span>
                    <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 font-mono text-2xs">
                      {capabilities?.emergencyHotkey ?? "Ctrl+Shift+F12"}
                    </kbd>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void emergencyStop()}
                  >
                    <Square size={13} className="mr-1.5" />
                    Stop all
                  </Button>
                </Panel>
              )}
              {!loading &&
                page === "settings" &&
                settingsSection === "macroDiagnostics" && (
                  <MacroDiagnostics
                    capabilities={capabilities}
                    onCapture={() => openWorkspaceSettings("macroCapture")}
                  />
                )}
              {!loading &&
                page === "settings" &&
                settingsSection === "macroCapture" && (
                  <MacroCaptureSettings
                    sessionId={sessionId}
                    captureReady={captureReady}
                    templates={templates}
                    refresh={refresh}
                    reportError={reportError}
                  />
                )}
              {page === "settings" && settingsSection === "priority" && (
                <RoutinePriority
                  profile={profile}
                  disabled={profileEditingDisabled}
                  onChange={editProfile}
                />
              )}
              {page === "settings" &&
                settingsSection === "detourPreview" &&
                (targetAccountId && snapshot ? (
                  <DetourPreview
                    key={targetAccountId}
                    profile={profile}
                    draft={profileDirty}
                    accountId={targetAccountId}
                    programs={programs}
                    templates={templates}
                    automatic={!!accountSettings?.navigation?.enabled}
                    accountIssue={detourAccountIssue}
                  />
                ) : (
                  <Panel title="Detour preview">
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {targetAccountId
                        ? "The profile could not be loaded."
                        : "Select an account to preview its visits."}
                    </p>
                  </Panel>
                ))}
              {page === "collect" && (
                <CollectionRoutes
                  key={targetAccountId}
                  profile={profile}
                  accountId={targetAccountId}
                  programs={programs}
                  navigation={navigationInfo}
                  draft={profileDirty}
                  disabled={profileEditingDisabled}
                  onAutomaticTravelSettings={openGameRouting}
                  onGatherTravelSettings={openGatherRouting}
                  onRecordingTools={() => openWorkspacePage("universal")}
                  onChange={editProfile}
                />
              )}
              {page === "bss" && (
                <div className="flex flex-wrap items-center gap-2 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-xs">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <span className="text-[var(--color-text-secondary)]">
                      Start:{" "}
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {profile.automaticNavigation
                          ? "Automatic hive travel"
                          : firstGatherField.routeProgramId
                            ? "Hive"
                            : firstGatherField.field}
                      </span>
                    </span>
                    {accountSettings?.navigation && (
                      <>
                        <span className="rounded bg-[var(--color-surface-muted)] px-2 py-0.5 text-2xs text-[var(--color-text-secondary)]">
                          Hive #{accountSettings.navigation.preferredHiveSlot} ·{" "}
                          {accountSettings.navigation.claimMethod ===
                          "firstAvailable"
                            ? "First available"
                            : "Preferred first"}
                        </span>
                        <span className="rounded bg-[var(--color-surface-muted)] px-2 py-0.5 text-2xs capitalize text-[var(--color-text-secondary)]">
                          {accountSettings.navigation.moveMethod ?? "walk"}
                          {profile.automaticNavigation &&
                          accountSettings.navigation.moveMethod === "cannon" &&
                          accountSettings.navigation.beeCount >= 25 &&
                          accountSettings.navigation.fastPineReturn
                            ? " + Fast Pine"
                            : ""}
                        </span>
                        <span className="rounded bg-[var(--color-surface-muted)] px-2 py-0.5 text-2xs tabular-nums text-[var(--color-text-muted)]">
                          {accountSettings.moveSpeed} studs/s ·{" "}
                          {accountSettings.navigation.beeCount} bees
                        </span>
                      </>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-3xs font-medium ${inputReady && (!profile.automaticNavigation || captureReady) ? "bg-emerald-500/10 text-emerald-400" : "bg-amber-500/10 text-amber-400"}`}
                    >
                      {inputReady &&
                      (!profile.automaticNavigation || captureReady)
                        ? "Host ready"
                        : "Check permissions"}
                    </span>
                  </div>
                  <Help label="starting position">
                    {profile.automaticNavigation
                      ? "Sentra claims a hive, travels to the selected field, then returns for conversion. Keep Roblox visible and focused."
                      : firstGatherField.routeProgramId
                        ? "Start at your calibrated hive position. Your recorded route runs before gathering."
                        : `Position your character in ${firstGatherField.field} before starting. Add recorded routes to travel from the hive.`}
                  </Help>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2 text-xs"
                    title="Settings → Game → Routing"
                    onClick={openGameRouting}
                  >
                    Configure routes{" "}
                    <ArrowUpRight
                      size={13}
                      className="ml-1.5"
                      aria-hidden="true"
                    />
                  </Button>
                </div>
              )}
              {page === "planters" && (
                <PlanterTimeline
                  planters={profile.planters}
                  headingRef={planterHeading}
                  disabled={profileEditingDisabled}
                  needsSetup={(job) =>
                    Boolean(
                      planterTravelIssue(
                        job,
                        !!profile.automaticNavigation,
                        planterGatherGap,
                      ) ||
                      planterSetupIssue(
                        job,
                        programs,
                        templates,
                        targetAccountId,
                      ),
                    )
                  }
                  onEdit={openPlanterEditor}
                  onAddBlock={(block, opener) => addPlanter(opener, block)}
                  onAddInterval={addPlanter}
                  onChange={changePlanters}
                />
              )}
              {page === "settings" && settingsSection === "launch" && (
                <Panel title="Launch destination">
                  <Field label="Game ID or Roblox link">
                    <input
                      className={inputClass}
                      value={launchTarget}
                      disabled={busy || !targetAccountId}
                      onChange={(event) =>
                        setLaunchTargets((current) => ({
                          ...current,
                          [targetAccountId]: event.target.value,
                        }))
                      }
                      placeholder="1537690962 or a private-server link"
                    />
                  </Field>
                  <p className="text-2xs leading-relaxed text-[var(--color-text-muted)]">
                    {targetAccountId
                      ? "Used for the next launch from Macro for this account. Blank uses Bee Swarm Simulator when no client is pinned. Kept in this workspace, not saved to Game settings."
                      : "Select an account in Accounts to set its launch destination."}
                  </p>
                </Panel>
              )}
              <div
                className={
                  page === "settings" && settingsSection === "profiles"
                    ? ""
                    : "hidden"
                }
              >
                <ProfileTransfer
                  profile={profile}
                  accountId={targetAccountId}
                  disabled={
                    (busy && !fileTransferBusy) || presetBusy || setupBusy
                  }
                  onWorkingChange={reportTransferWorking}
                  onError={reportError}
                  onNotice={setNotice}
                  onCommitted={commitProfile}
                />
              </div>
              <div
                className={
                  page === "settings" && settingsSection === "presets"
                    ? ""
                    : "hidden"
                }
              >
                {presetLibraryOpened && (
                  <PresetLibrary
                    profile={profile}
                    accountId={targetAccountId}
                    disabled={busy || fileTransferBusy || setupBusy}
                    onWorkingChange={reportPresetWorking}
                    onError={reportError}
                    onNotice={setNotice}
                    onImported={editProfile}
                  />
                )}
              </div>
              {!loading &&
                ["bss", "collect", "settings"].includes(page) &&
                (page !== "settings" ||
                  settingsSection === "navigation" ||
                  settingsSection === "backpack") && (
                  <div>
                    {page === "settings" && (
                      <header className="mb-2 space-y-1 border-t border-[var(--color-border)] pt-3">
                        <h3 className="text-xs font-semibold">
                          Gather profile · routes and return
                        </h3>
                        <p className="text-2xs leading-relaxed text-[var(--color-text-muted)]">
                          These options belong to the selected Gather card. Use
                          Save at the top of Macro, not Save game settings.
                        </p>
                      </header>
                    )}
                    <BssSettings
                      key={targetAccountId}
                      accountId={targetAccountId}
                      profile={profile}
                      selectedFieldId={gatherSelections[targetAccountId]}
                      onSelectField={selectGatherField}
                      recordedTravelHeadingRef={focusRecordedTravel}
                      onChange={editProfile}
                      programs={programs}
                      templates={templates}
                      disabled={profileEditingDisabled}
                      onCapture={() => openWorkspaceSettings("macroCapture")}
                      onTravelSettings={openGameRouting}
                      navigationInfo={navigationInfo}
                      settingsPanel={page === "settings" ? "all" : "navigation"}
                      section={
                        page === "bss"
                          ? "gather"
                          : page === "collect"
                            ? "collect"
                            : "settings"
                      }
                    />
                  </div>
                )}
            </div>
          </div>
          {!loading && page === "experimental" && (
            <MacroDiagnostics
              capabilities={capabilities}
              onCapture={() => openWorkspacePage("vision")}
            />
          )}
          {!loading && page === "vision" && (
            <MacroCaptureSettings
              sessionId={sessionId}
              captureReady={captureReady}
              templates={templates}
              refresh={refresh}
              reportError={reportError}
            />
          )}
          {!loading && page === "logs" && (
            <Panel
              title="Activity log"
              description="Runtime events and failures reported by the native macro service."
            >
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_140px_160px]">
                <Field label="Search activity">
                  <input
                    className={inputClass}
                    value={logSearch}
                    onChange={(event) => setLogSearch(event.target.value)}
                    placeholder="Filter tasks or messages…"
                  />
                </Field>
                <Field label="Activity level">
                  <select
                    className={inputClass}
                    value={logLevel}
                    onChange={(event) => setLogLevel(event.target.value)}
                  >
                    <option value="all">All levels</option>
                    <option value="info">Info</option>
                    <option value="warn">Warnings</option>
                    <option value="error">Errors</option>
                  </select>
                </Field>
                <Field label="Activity account">
                  <select
                    className={inputClass}
                    value={logScope}
                    onChange={(event) => setLogScope(event.target.value)}
                  >
                    <option value="all">All accounts</option>
                    <option value="selected">Selected account</option>
                  </select>
                </Field>
              </div>
              <p className="text-xs text-[var(--color-text-muted)]">
                {visibleLogs.length} of {snapshot?.logs?.length ?? 0} events
              </p>
              <div className="max-h-[540px] overflow-y-auto styled-scrollbar divide-y divide-[var(--color-border)]">
                {visibleLogs.map((log, index) => (
                  <div
                    key={index}
                    className="-mx-1 flex gap-3 rounded-md px-1 py-2 text-xs transition-colors hover:bg-[var(--color-surface-muted)]/50"
                  >
                    <time className="shrink-0 text-[var(--color-text-muted)]">
                      {log.timestamp
                        ? new Date(log.timestamp).toLocaleTimeString()
                        : ""}
                    </time>
                    <span
                      className={`w-12 shrink-0 uppercase ${
                        log.level === "error"
                          ? "text-red-400"
                          : log.level === "warn"
                            ? "text-amber-400"
                            : "text-[var(--color-text-muted)]"
                      }`}
                    >
                      {log.level ?? "info"}
                    </span>
                    <div className="min-w-0 flex-1 wrap-break-word">
                      {log.task && (
                        <p className="font-medium text-[var(--color-text-primary)]">
                          {log.task}
                        </p>
                      )}
                      <p>{log.message}</p>
                    </div>
                  </div>
                ))}
                {!visibleLogs.length && (
                  <p className="text-xs text-[var(--color-text-muted)] py-3">
                    {snapshot?.logs?.length
                      ? "No events match these filters."
                      : "Macro events will appear here when a runtime starts."}
                  </p>
                )}
              </div>
            </Panel>
          )}
        </div>
      </div>
      {profileDirty &&
        discardAccount === targetAccountId &&
        createPortal(
          <ConfirmModal
            isOpen
            onClose={() => setDiscardAccount(undefined)}
            onConfirm={() => {
              if (operationActive.current || profileTransferActive.current)
                return;
              clearProfileDraft(targetAccountId);
              setNotice("Unsaved profile changes discarded.");
              window.requestAnimationFrame(() => {
                if (selectedClient.current.accountId === targetAccountId)
                  macroHeading.current?.focus();
              });
            }}
            title="Discard profile changes?"
            message="Restore this account’s saved profile, or its defaults if it has never been saved. Other accounts are not affected."
            cancelText="Keep editing"
            confirmText="Discard changes"
            isDangerous
          />,
          document.body,
        )}
      {page === "planters" &&
        createPortal(
          <Dialog isOpen={!!editingPlanter} onClose={closePlanterEditor}>
            <DialogContent
              restoreFocus={restorePlanterFocus}
              aria-label="Edit planter"
              className="flex max-h-[calc(100dvh-2rem)] max-w-[720px] flex-col bg-[var(--color-titlebar)] bg-none"
            >
              <DialogHeader className="shrink-0 px-3 py-1.5">
                <DialogTitle className="text-base">Edit planter</DialogTitle>
                <DialogClose aria-label="Close planter editor" />
              </DialogHeader>
              {editingPlanter && (
                <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-3 styled-scrollbar">
                  <fieldset
                    disabled={profileEditingDisabled}
                    className="min-w-0"
                  >
                    <PlanterTracks
                      key={editingPlanter.id}
                      selectedId={editingPlanter.id}
                      profile={profile}
                      accountId={targetAccountId}
                      programs={programs}
                      templates={templates}
                      navigation={navigationInfo}
                      onChange={changePlanters}
                      onCapture={() => {
                        setPlanterEditor(undefined);
                        openWorkspaceSettings("macroCapture");
                      }}
                      onRecorder={() => {
                        setPlanterEditor(undefined);
                        openWorkspacePage("universal");
                      }}
                      onTravelSettings={(fieldId) => {
                        setPlanterEditor(undefined);
                        if (fieldId) openGatherRouting(fieldId);
                        else openGameRouting();
                      }}
                    />
                  </fieldset>
                </div>
              )}
              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border)] bg-[var(--color-surface-strong)] px-4 py-2">
                <p className="text-xs text-[var(--color-text-muted)]">
                  Done keeps your draft. Use Save changes in Macro to apply it.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={closePlanterEditor}
                >
                  Done
                </Button>
              </div>
            </DialogContent>
          </Dialog>,
          document.body,
        )}
      <footer className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 sm:px-4">
        {latestRuntime?.error && !error && (
          <p role="status" className="mb-2 text-xs text-red-400">
            {latestRuntime.error}
          </p>
        )}
        <div className="grid gap-2 @min-[560px]:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] px-3 py-1.5 text-xs">
              <span className="text-[var(--color-text-muted)]">Status</span>
              <span
                className={`inline-flex items-center gap-2 font-medium ${targetRuntime?.state === "running" ? "text-emerald-400" : latestRuntime?.error ? "text-red-400" : ""}`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {statusLabel}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Button
                size="sm"
                disabled={!canStart}
                title={
                  selectedClientUnavailable
                    ? unavailableClientMessage
                    : needsSetup
                      ? "Complete game setup for this account before starting Gather."
                      : needsCapture
                        ? "Allow screen capture before starting automatic travel."
                        : undefined
                }
                aria-label={
                  targetRuntime?.state === "paused"
                    ? "Resume macro"
                    : workflow === "universal"
                      ? "Start macro"
                      : "Start Bee Swarm"
                }
                onClick={() => void startSelected()}
              >
                <Play size={16} fill="currentColor" className="mr-2" />
                {targetRuntime?.state === "paused" ? "Resume" : "Start"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="Pause macro"
                disabled={busy || targetRuntime?.state !== "running"}
                onClick={() =>
                  targetRuntime &&
                  void perform({ action: "pause", contextId: targetRuntime.id })
                }
              >
                <Pause size={16} className="mr-2" />
                Pause
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="Stop this macro"
                title={canCancelStart ? "Cancel pending start" : undefined}
                disabled={
                  !canCancelStart && (busy || (!targetRuntime && !recording))
                }
                onClick={() => {
                  if (cancelStart()) return;
                  if (recording) void stopRecording();
                  else if (targetRuntime)
                    void perform({
                      action: "stop",
                      contextId: targetRuntime.id,
                    });
                }}
              >
                <Square size={15} className="mr-2" />
                Stop
              </Button>
            </div>
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="flex min-w-0 items-center justify-between gap-3 rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] px-3 py-1.5 text-xs">
              <span className="shrink-0 text-[var(--color-text-muted)]">
                Routine
              </span>
              <span className="min-w-0 truncate font-medium">
                {targetRuntime
                  ? (programs.find(
                      (program) => program.id === targetRuntime.programId,
                    )?.name ??
                    targetRuntime.task ??
                    "Macro sequence")
                  : workflow === "universal"
                    ? (programs.find(
                        (program) => program.id === selectedProgramId,
                      )?.name ?? "Choose a recording in Tools")
                    : (profile.fieldRotation?.length ?? 0) > 1
                      ? `${profile.fieldRotation!.length} fields · ${profile.loops === 0 ? "continuous" : `${profile.loops} rounds`}`
                      : `${firstGatherField.field} · ${firstGatherField.pattern === "script" ? (firstGatherField.scriptPattern?.name ?? "Lua pattern") : firstGatherField.pattern}`}
              </span>
            </div>
            <div className="flex h-9 items-center gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] px-3">
              <Users
                size={15}
                className="shrink-0 text-[var(--color-text-muted)]"
              />
              <span className="shrink-0 text-xs text-[var(--color-text-muted)]">
                Account
              </span>
              {accountSelection.length > 1 ? (
                <select
                  aria-label="Macro account"
                  className="min-w-0 flex-1 bg-transparent text-right text-xs outline-none"
                  value={targetAccountId}
                  disabled={busy || recording}
                  onChange={(event) => setChosenAccountId(event.target.value)}
                >
                  {accountSelection.map((id, index) => (
                    <option key={id} value={id}>
                      {privacyMode
                        ? `Account ${index + 1}`
                        : (accounts.find((account) => account.id === id)
                            ?.username ?? "Selected account")}
                      {profileDrafts.has(id) ? " · unsaved" : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="min-w-0 flex-1 truncate text-right text-xs">
                  {targetAccountId
                    ? privacyMode
                      ? "Selected account"
                      : (targetAccount?.username ??
                        targetSession?.username ??
                        "Selected account")
                    : "Choose in Accounts"}
                </span>
              )}
              <Button
                variant="ghost"
                size="iconSm"
                aria-label="Refresh macro status"
                disabled={busy}
                onClick={() => void runOperation()}
              >
                <RotateCcw size={13} />
              </Button>
            </div>
            {(accountSessions.length > 1 || selectedClientUnavailable) && (
              <label className="flex h-8 items-center gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] px-3 text-xs">
                <span className="text-[var(--color-text-muted)]">Client</span>
                <select
                  aria-label="Macro client"
                  className="min-w-0 flex-1 bg-transparent text-right outline-none"
                  disabled={busy || recording}
                  value={sessionId}
                  onChange={(event) =>
                    pinClient(targetAccountId, event.target.value)
                  }
                >
                  {selectedClientUnavailable && (
                    <option value={sessionId}>Unavailable</option>
                  )}
                  {!accountSessions.length && (
                    <option value="">Open a new client</option>
                  )}
                  {accountSessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      PID {session.process.pid} · {session.placeId}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
