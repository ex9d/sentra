import { api } from "@renderer/api";
import { platform } from "@renderer/api/platform";
import {
  getVisibleSidebarTabs,
  sanitizeSidebarHidden,
  sanitizeSidebarOrder,
  SIDEBAR_TAB_IDS,
} from "@shared/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Search } from "lucide-react";
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import notificationIcon from "../../../assets/branding/256x256.png";
import { queryKeys } from "../../shared/queryKeys";
import ErrorBoundary from "./components/ErrorBoundary";
import { useTabTransition } from "./hooks/useTabTransition";
import InstanceSelectionModal from "./components/Modals/InstanceSelectionModal";
import JoinModal from "./components/Modals/JoinModal";
import TwoFactorModal from "./components/Modals/TwoFactorModal";
import { ThemeEffects } from "./components/ThemeEffects";
import { Snowfall } from "./components/Snowfall";
import AlertDialog from "./components/UI/dialogs/AlertDialog";
import { SentraLogo } from "./components/UI/icons/SentraLogo";
import LoadingSpinner, {
  LoadingSpinnerFullPage,
} from "./components/UI/feedback/LoadingSpinner";
import NotificationTray from "./components/UI/feedback/NotificationTray";
import ContextMenu from "./components/UI/menus/ContextMenu";
import Sidebar from "./components/UI/navigation/Sidebar";
import TopNav from "./components/UI/navigation/TopNav";
import BulkActionModal from "./features/auth/BulkActionModal";
import AccountsTab from "./features/auth/index";
import AddAccountModal from "./features/auth/Modals/AddAccountModal";
import {
  isRobloxLoginCancelled,
  normalizeImportCredential,
  throwIfImportCancelled,
  type AccountImportOptions,
} from "./features/auth/accountImport";
import {
  browserAuthError,
  browserSignInPrompt,
} from "./features/auth/browserAuth";
import EditNoteModal from "./features/auth/Modals/EditNoteModal";
import { useCommandPaletteStore } from "./features/command-palette/stores/useCommandPaletteStore";
import {
  FullscreenExitButton,
  FullscreenGateExit,
} from "./features/fullscreen/FullscreenExit";
import { useFullscreen } from "./features/fullscreen/FullscreenProvider";
import { useInstallations } from "./features/install/stores/useInstallationsStore";
import {
  OnboardingScreen,
  useHasCompletedOnboarding,
  useOnboardingStore,
} from "./features/onboarding";
import SnackbarContainer from "./features/system/components/SnackbarContainer";
import {
  useNotificationTrayStore,
  useNotifyServerLocation,
} from "./features/system/stores/useNotificationTrayStore";
import { useNotification } from "./features/system/stores/useSnackbarStore";
import {
  useAccountsManager,
  useAccountStatusPolling,
  useFriends,
  useSettingsManager,
} from "./hooks/queries";
import { useClickOutside } from "./hooks/useClickOutside";
import { useFriendJoinPopup } from "./hooks/useFriendJoinPopup";
import { useFriendPresenceNotifications } from "./hooks/useFriendPresenceNotifications";
import { useSidebarResize } from "./hooks/useSidebarResize";
import {
  bulkOperationLimiter,
  executeWithRetry,
  isRateLimitError,
  sleep,
} from "./lib/rateLimiter";
import {
  useSelectedIds,
  useSelectionStore,
  useSetSelectedIds,
} from "./stores/useSelectionStore";
import {
  useActiveMenu,
  useActiveTab,
  useAvailableInstallations,
  useCloseModal,
  useEditingAccount,
  useInfoAccount,
  useModals,
  useNavLayout,
  useOpenModal,
  usePendingLaunchConfig,
  useSelectedGame,
  useSetActiveMenu,
  useSetActiveTab,
  useSetAvailableInstallations,
  useSetEditingAccount,
  useSetInfoAccount,
  useSetPendingLaunchConfig,
  useSetSelectedGame,
} from "./stores/useUIStore";
import {
  useBlurIntensity,
  useContentRadius,
  useFontWeight,
  useIconWeight,
  useInitViewPreferencesFromBackend,
  useMotionSpeed,
  useNavBorderStyle,
  useUIDensity,
} from "./stores/useViewPreferencesStore";
import { Account, AccountStatus, JoinMethod, type JoinConfig } from "./types";
import { resolvePrimaryAccount } from "./utils/primaryAccount";
import { getDominantAccentColorFromImageUrl } from "./utils/imageAccentColor";
import { isActiveStatus, mapPresenceToStatus } from "./utils/statusUtils";
import { applyAccentColor } from "./utils/themeUtils";
const ProfileTab = lazy(() => import("./features/profile/index"));
const FriendsTab = lazy(() => import("./features/friends/index"));
const GroupsTab = lazy(() => import("./features/groups/index"));
const GamesTab = lazy(() => import("./features/games/index"));
const CatalogTab = lazy(() => import("./features/catalog/index"));
const InventoryTab = lazy(() => import("./features/inventory/index"));
const TransactionsTab = lazy(() => import("./features/transactions/index"));
const LogsTab = lazy(() => import("./features/system/LogsView"));
const SettingsTab = lazy(() => import("./features/settings/index"));
const AvatarTab = lazy(() => import("./features/avatar/index"));
const InstallTab = lazy(() => import("./features/install/index"));
const WatcherTab = lazy(() => import("./features/watcher/index"));
const SniperTab = lazy(() => import("./features/sniper/index"));
const GeneratorTab = lazy(() => import("./features/generator/index"));
const MacroTab = lazy(() => import("./features/macro/index"));
const AccountSettingsTab = lazy(
  () => import("./features/accountSettings/index"),
);
const GameDetailsModal = lazy(
  () => import("./features/games/Modals/GameDetailsModal"),
);
const AccessoryDetailsModal = lazy(
  () => import("./features/avatar/Modals/AccessoryDetailsModal"),
);
const UniversalProfileModal = lazy(
  () => import("./components/Modals/UniversalProfileModal"),
);
const CommandPalette = lazy(() => import("./features/command-palette/index"));
const isMac = platform?.isMac ?? false;
const App: React.FC = () => {
  const lastAvatarRefreshAtRef = useRef(0);
  const avatarRefreshInFlightRef = useRef(false);
  const launchInProgressRef = useRef(false);
  const onboardingInitializedRef = useRef(false);
  const { showNotification } = useNotification();
  const queryClient = useQueryClient();
  const hasCompletedOnboarding = useHasCompletedOnboarding();
  const isInitialized = useOnboardingStore((state) => state.isInitialized);
  const initializeFirstLaunch = useOnboardingStore(
    (state) => state.initializeFirstLaunch,
  );
  useEffect(() => {
    if (onboardingInitializedRef.current) return;
    onboardingInitializedRef.current = true;
    initializeFirstLaunch();
  }, [initializeFirstLaunch]);
  const refreshRecentlyPlayed = useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: queryKeys.games.recentlyPlayed(),
    });
  }, [queryClient]);
  const notifyServerLocation = useNotifyServerLocation();
  const addTrayNotification = useNotificationTrayStore(
    (state) => state.addNotification,
  );
  const openCommandPalette = useCommandPaletteStore((s) => s.open);
  const isCommandPaletteOpen = useCommandPaletteStore((s) => s.isOpen);
  const activeTab = useActiveTab();
  const setActiveTabState = useSetActiveTab();
  const navigateToTab = useTabTransition();
  const modals = useModals();
  const openModal = useOpenModal();
  const closeModal = useCloseModal();
  const activeMenu = useActiveMenu();
  const setActiveMenu = useSetActiveMenu();
  const editingAccount = useEditingAccount();
  const setEditingAccount = useSetEditingAccount();
  const infoAccount = useInfoAccount();
  const setInfoAccount = useSetInfoAccount();
  const selectedGame = useSelectedGame();
  const setSelectedGame = useSetSelectedGame();
  const pendingLaunchConfig = usePendingLaunchConfig();
  const setPendingLaunchConfig = useSetPendingLaunchConfig();
  const [batchLaunchCallback, setBatchLaunchCallback] = useState<
    ((path?: string) => void) | null
  >(null);
  const availableInstallations = useAvailableInstallations();
  const setAvailableInstallations = useSetAvailableInstallations();
  const selectedIds = useSelectedIds();
  const setSelectedIds = useSetSelectedIds();
  const navLayout = useNavLayout();
  const fullscreenActive = useFullscreen()?.active ?? false;
  const wasFullscreen = useRef(false);
  const mainContent = useRef<HTMLElement>(null);
  const lastWorkspaceFocus = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const exited = wasFullscreen.current && !fullscreenActive;
    wasFullscreen.current = fullscreenActive;
    if (exited && document.activeElement === document.body) {
      if (lastWorkspaceFocus.current?.isConnected)
        lastWorkspaceFocus.current.focus({ preventScroll: true });
      if (document.activeElement === document.body)
        mainContent.current?.focus({ preventScroll: true });
    }
  }, [fullscreenActive]);
  const contentRadius = useContentRadius();
  const navBorderStyle = useNavBorderStyle();
  const uiDensity = useUIDensity();
  const blurIntensity = useBlurIntensity();
  const iconWeight = useIconWeight();
  const motionSpeed = useMotionSpeed();
  const fontWeight = useFontWeight();
  // Mirror appearance settings onto <html> so CSS custom properties (spacing,
  // motion, radii, blur) also reach portalled UI rendered outside #app-container.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.radius = contentRadius;
    root.dataset.navBorder = navBorderStyle;
    root.dataset.density = uiDensity;
    root.dataset.blur = blurIntensity;
    root.dataset.iconWeight = iconWeight;
    root.dataset.motion = motionSpeed;
    root.dataset.fontWeight = fontWeight;
  }, [
    contentRadius,
    navBorderStyle,
    uiDensity,
    blurIntensity,
    iconWeight,
    motionSpeed,
    fontWeight,
  ]);
  const {
    accounts,
    isLoading: isLoadingAccounts,
    setAccounts,
    addAccount,
  } = useAccountsManager();
  useInitViewPreferencesFromBackend();
  const {
    settings,
    isLoading: isLoadingSettings,
    loadStatus: settingsLoadStatus,
    retrySettings,
    updateSettings,
  } = useSettingsManager();
  const primaryAccount = isLoadingSettings
    ? null
    : resolvePrimaryAccount(accounts, settings.primaryAccountId);
  // Mirror the accent-gradient opt-out onto <html> so the CSS gate reaches
  // portalled surfaces as well as the shell.
  useEffect(() => {
    document.documentElement.dataset.accentGradient =
      settings.accentGradient === false ? "off" : "on";
  }, [settings.accentGradient]);
  const selectedAccounts = useMemo(
    () => accounts.filter((account) => selectedIds.has(account.id)),
    [accounts, selectedIds],
  );
  const usesPrimaryAccount =
    selectedAccounts.length === 0 && primaryAccount !== null;
  const accountScope = useMemo(
    () =>
      selectedAccounts.length === 0 && primaryAccount
        ? [primaryAccount]
        : selectedAccounts,
    [primaryAccount, selectedAccounts],
  );
  const contextAccount = accountScope.length === 1 ? accountScope[0] : null;
  useEffect(() => {
    if (!isLoadingAccounts && selectedAccounts.length !== selectedIds.size) {
      setSelectedIds(new Set(selectedAccounts.map((account) => account.id)));
    }
  }, [isLoadingAccounts, selectedAccounts, selectedIds.size, setSelectedIds]);
  const lookupAccount =
    contextAccount ?? accountScope.find((account) => account.cookie) ?? null;
  const [removeAccountOpen, setRemoveAccountOpen] = useState(false);
  const [removeAccountId, setRemoveAccountId] = useState<string | null>(null);
  const [removeMultipleCount, setRemoveMultipleCount] = useState(0);
  const [editingNoteAccounts, setEditingNoteAccounts] = useState<
    Account[] | null
  >(null);
  const [bulkActionOpen, setBulkActionOpen] = useState(false);
  const [bulkActionType, setBulkActionType] = useState<
    "addFriend" | "joinGroup" | null
  >(null);
  const [isBulkActionProcessing, setIsBulkActionProcessing] = useState(false);
  const [bulkTransactionsOpen, setBulkTransactionsOpen] = useState(false);
  const [showBrowserCustomDialog, setShowBrowserCustomDialog] = useState(false);
  const [browserCustomUrl, setBrowserCustomUrl] = useState("");
  const [browserCustomAccountIds, setBrowserCustomAccountIds] =
    useState<Set<string> | null>(null);
  const refreshAccountAvatarUrls = useCallback(
    async (options?: { force?: boolean }) => {
      const force = options?.force ?? false;
      const now = Date.now();
      const minIntervalMs = 60 * 1000;
      if (!force && now - lastAvatarRefreshAtRef.current < minIntervalMs)
        return;
      if (avatarRefreshInFlightRef.current) return;
      avatarRefreshInFlightRef.current = true;
      const currentAccounts =
        queryClient.getQueryData<Account[]>(queryKeys.accounts.list()) || [];
      const userIds = currentAccounts
        .map((a) => Number(a.userId))
        .filter((id) => Number.isFinite(id));
      if (userIds.length === 0) {
        avatarRefreshInFlightRef.current = false;
        return;
      }
      try {
        const currentSelectedIds = useSelectionStore.getState().selectedIds;
        const primaryId = queryClient.getQueryData<{
          primaryAccountId?: string | null;
        }>(queryKeys.settings.snapshot())?.primaryAccountId;
        const cookie =
          currentSelectedIds.size === 0
            ? resolvePrimaryAccount(currentAccounts, primaryId)?.cookie
            : currentAccounts.find(
                (account) =>
                  currentSelectedIds.has(account.id) && account.cookie,
              )?.cookie;
        const avatarMap = await api.getBatchUserAvatars(
          userIds,
          "420x420",
          cookie,
        );
        setAccounts((prev) => {
          let changed = false;
          const next = prev.map((acc) => {
            const uid = Number(acc.userId);
            const nextUrl = Number.isFinite(uid) ? avatarMap[uid] : null;
            if (nextUrl && nextUrl !== acc.avatarUrl) {
              changed = true;
              return { ...acc, avatarUrl: nextUrl };
            }
            return acc;
          });
          return changed ? next : prev;
        });
        lastAvatarRefreshAtRef.current = now;
      } catch (error) {
        console.warn(
          "[accounts] failed to refresh avatar thumbnails",
          error instanceof Error ? error.message : String(error),
        );
        showNotification("Failed to refresh avatar thumbnails", "error");
      } finally {
        avatarRefreshInFlightRef.current = false;
      }
    },
    [queryClient, setAccounts],
  );
  const initialAvatarRefreshRef = useRef(false);
  useEffect(() => {
    if (isLoadingAccounts) return;
    let startupTimer: ReturnType<typeof setTimeout> | null = null;
    if (!initialAvatarRefreshRef.current) {
      startupTimer = setTimeout(() => {
        void refreshAccountAvatarUrls({ force: true });
        initialAvatarRefreshRef.current = true;
      }, 1500);
    }
    const intervalId = window.setInterval(() => {
      void refreshAccountAvatarUrls();
    }, 60 * 1000);
    return () => {
      if (startupTimer) clearTimeout(startupTimer);
      window.clearInterval(intervalId);
    };
  }, [isLoadingAccounts, refreshAccountAvatarUrls]);
  const joinDateBackfillRef = useRef(false);
  const premiumBackfillRef = useRef(false);
  useEffect(() => {
    if (isLoadingAccounts || joinDateBackfillRef.current) return;
    const missing = accounts.filter((a) => !a.joinDate && a.userId);
    if (missing.length === 0) return;
    joinDateBackfillRef.current = true;
    const userIds = missing
      .map((a) => Number(a.userId))
      .filter((id) => Number.isFinite(id));
    if (userIds.length === 0) return;
    const timer = setTimeout(() => {
      api
        .getBatchJoinDates(userIds)
        .then((dateMap) => {
          setAccounts((prev) =>
            prev.map((acc) => {
              if (acc.joinDate) return acc;
              const uid = Number(acc.userId);
              const created = Number.isFinite(uid) ? dateMap[uid] : undefined;
              if (created) return { ...acc, joinDate: created };
              return acc;
            }),
          );
        })
        .catch((err) => console.warn("[joinDate backfill] failed:", err));
    }, 3000);
    return () => clearTimeout(timer);
  }, [isLoadingAccounts, accounts, setAccounts]);
  useEffect(() => {
    if (isLoadingAccounts || premiumBackfillRef.current) return;
    const missingPremium = accounts.filter(
      (a) => a.cookie && a.userId && a.isPremium === undefined,
    );
    if (missingPremium.length === 0) return;
    premiumBackfillRef.current = true;
    const timer = setTimeout(() => {
      Promise.all(
        missingPremium.map(async (account) => {
          const userId = Number(account.userId);
          if (!Number.isFinite(userId))
            return { id: account.id, isPremium: false };
          try {
            const details = await api.getExtendedUserDetails(
              account.cookie!,
              userId,
            );
            return { id: account.id, isPremium: details?.isPremium ?? false };
          } catch {
            return { id: account.id, isPremium: false };
          }
        }),
      )
        .then((updates) => {
          setAccounts((prev) =>
            prev.map((acc) => {
              const update = updates.find((u) => u.id === acc.id);
              return update ? { ...acc, isPremium: update.isPremium } : acc;
            }),
          );
        })
        .catch((err) => console.warn("[premium backfill] failed:", err));
    }, 3000);
    return () => clearTimeout(timer);
  }, [isLoadingAccounts, accounts, setAccounts]);
  const sidebarTabOrder = useMemo(
    () => sanitizeSidebarOrder(settings.sidebarTabOrder),
    [settings.sidebarTabOrder],
  );
  const sidebarHiddenTabs = useMemo(
    () => sanitizeSidebarHidden(settings.sidebarHiddenTabs),
    [settings.sidebarHiddenTabs],
  );
  const visibleSidebarTabs = useMemo(
    () => getVisibleSidebarTabs(sidebarTabOrder, sidebarHiddenTabs),
    [sidebarHiddenTabs, sidebarTabOrder],
  );
  useAccountStatusPolling();
  const sidebarRef = useRef<HTMLElement>(null);
  const { sidebarWidth, isResizing, setIsResizing } = useSidebarResize();
  const filterRef = useRef<HTMLDivElement>(null);
  useClickOutside(filterRef, () => {});
  useEffect(() => {
    if (!activeMenu) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (
        !target.closest("[data-menu-id]") &&
        !target.closest(".fixed.z-\\[1100\\]")
      ) {
        setActiveMenu(null);
      }
    };
    const handleScroll = () => setActiveMenu(null);
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [activeMenu, setActiveMenu]);
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        if (!isCommandPaletteOpen) {
          openCommandPalette();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openCommandPalette, isCommandPaletteOpen]);
  const contextAccountId = contextAccount?.id;
  useEffect(() => {
    if (!contextAccountId || isLoadingAccounts) return;
    void refreshAccountAvatarUrls();
  }, [contextAccountId, isLoadingAccounts, refreshAccountAvatarUrls]);
  const accentAvatarUrl =
    contextAccount?.avatarUrl || primaryAccount?.avatarUrl || null;
  useEffect(() => {
    if (!settings.useDynamicAccentColor || !accentAvatarUrl) return;
    const controller = new AbortController();
    getDominantAccentColorFromImageUrl(accentAvatarUrl, {
      signal: controller.signal,
    })
      .then((hex) => {
        if (controller.signal.aborted) return;
        applyAccentColor(hex);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.warn(
          "[theme] failed to derive accent from avatar thumbnail",
          error,
        );
      });
    return () => controller.abort();
  }, [accentAvatarUrl, settings.useDynamicAccentColor]);
  const { data: friendsData = [] } = useFriends(contextAccount);
  useFriendPresenceNotifications(
    friendsData,
    !!contextAccount,
    contextAccount?.id,
  );
  useFriendJoinPopup();
  const [quickProfileUserId, setQuickProfileUserId] = useState<string | null>(
    null,
  );
  useEffect(() => {
    const isSidebarTab = SIDEBAR_TAB_IDS.includes(activeTab);
    if (isSidebarTab && !visibleSidebarTabs.includes(activeTab)) {
      const fallbackTab = visibleSidebarTabs[0];
      if (fallbackTab) {
        setActiveTabState(fallbackTab);
      }
    }
  }, [activeTab, setActiveTabState, visibleSidebarTabs]);
  useEffect(() => {
    api.setDiscordRPCTab(activeTab).catch((error) => {
      console.error("Failed to set Discord RPC tab:", error);
    });
  }, [activeTab]);
  const [commandPaletteAccessory, setCommandPaletteAccessory] = useState<{
    id: number;
    name: string;
    imageUrl?: string;
    itemType?: string;
  } | null>(null);
  const handleCommandPaletteViewProfile = useCallback((userId: string) => {
    setQuickProfileUserId(userId);
  }, []);
  const handleCommandPaletteViewAccessory = useCallback(
    (item: {
      id: number;
      name: string;
      imageUrl?: string;
      itemType?: string;
    }) => {
      setCommandPaletteAccessory(item);
    },
    [],
  );
  const multiInstanceAllowed = settings.allowMultipleInstances;
  const performLaunch = async (config: JoinConfig, installPath?: string) => {
    closeModal("join");
    if (launchInProgressRef.current) {
      showNotification("A launch is already in progress.", "warning");
      return;
    }
    const currentAccounts =
      queryClient.getQueryData<Account[]>(queryKeys.accounts.list()) ??
      accounts;
    const accountsToLaunch = currentAccounts.filter((account) => {
      if (config.accountId) return account.id === config.accountId;
      return selectedIds.has(account.id);
    });
    if (accountsToLaunch.length === 0) {
      showNotification(
        config.accountId
          ? "The launch account is no longer saved."
          : "No accounts selected",
        "warning",
      );
      return;
    }
    const accountsWithCookie = accountsToLaunch.filter(
      (account) => account.cookie && !account.cookieInvalid,
    );
    if (accountsWithCookie.length === 0) {
      showNotification(
        "Select a signed-in account before launching.",
        "warning",
      );
      return;
    }
    if (accountsWithCookie.length > 1 && !multiInstanceAllowed) {
      showNotification(
        "Multi-instance launching is disabled in Settings.",
        "warning",
      );
      return;
    }
    let launchPlaceId: string | number = "";
    let launchJobId: string | undefined = undefined;
    let launchFriendId: string | undefined = undefined;
    let launchPrivateServerTarget: string | undefined = undefined;
    launchInProgressRef.current = true;
    try {
      if (config.method === JoinMethod.PlaceId) {
        launchPlaceId = config.target;
      } else if (config.method === JoinMethod.Friend) {
        const parts = config.target.split(":");
        if (parts.length === 2) {
          launchFriendId = parts[0];
          launchPlaceId = parts[1];
        }
      } else if (config.method === JoinMethod.PrivateServer) {
        const raw = config.target.trim();
        if (!raw) {
          showNotification("Private server target is required", "warning");
          return;
        }
        if (/^https:\/\//i.test(raw)) {
          try {
            const url = new URL(raw);
            const placeMatch = url.pathname.match(/\/games\/(\d+)/i);
            launchPlaceId =
              placeMatch?.[1] ?? url.searchParams.get("placeId") ?? "";
            launchPrivateServerTarget = raw;
          } catch {
            showNotification("Private server link is invalid", "warning");
            return;
          }
        } else if (!raw.includes("://") && raw.includes(":")) {
          const [placePart, ...serverParts] = raw.split(":");
          if (!placePart || !serverParts.length) {
            showNotification(
              "Use the format PlaceID:PrivateServerCode",
              "warning",
            );
            return;
          }
          launchPlaceId = placePart;
          launchPrivateServerTarget = serverParts.join(":");
        } else {
          showNotification(
            "Use a private server link or format like PlaceID:ServerCode",
            "warning",
          );
          return;
        }
      } else if (config.method === JoinMethod.Username) {
        const targetUser = await api.getUserByUsername(config.target);
        if (!targetUser) {
          showNotification(`User "${config.target}" not found`, "error");
          return;
        }
        const cookie = accountsWithCookie[0].cookie;
        if (!cookie) {
          showNotification(
            "First selected account needs a valid cookie to check presence",
            "error",
          );
          return;
        }
        const presence = await api.getUserPresence(cookie, targetUser.id);
        if (!presence || presence.userPresenceType !== 2) {
          showNotification(
            `${config.target} is not currently in a game`,
            "warning",
          );
          return;
        }
        const resolvedPlaceId = presence.placeId ?? presence.rootPlaceId;
        if (!resolvedPlaceId) {
          showNotification(
            "Unable to determine the game location for this user.",
            "error",
          );
          return;
        }
        launchPlaceId = resolvedPlaceId;
        launchJobId = presence.gameId ?? undefined;
        if (!launchJobId) launchFriendId = String(targetUser.id);
      } else if (config.method === JoinMethod.JobId) {
        if (config.target.includes(":")) {
          const [pid, jid] = config.target.split(":");
          launchPlaceId = pid;
          launchJobId = jid;
        } else {
          showNotification(
            'Launching by Job ID requires Place ID. Use Format "PlaceID:JobID"',
            "warning",
          );
          return;
        }
      }
      if (!launchPlaceId && !launchPrivateServerTarget) {
        showNotification("Invalid Place ID", "error");
        return;
      }
      showNotification(
        `Launching ${accountsWithCookie.length} account${accountsWithCookie.length === 1 ? "" : "s"}…`,
        "info",
      );
      const checkLocation = notifyServerLocation && Boolean(launchPlaceId);
      let launchedAny = false;
      const launchOneAccount = async (
        account: (typeof accountsToLaunch)[0],
      ) => {
        try {
          const logsBeforeLaunch = checkLocation
            ? await api.getLogs().catch(() => [])
            : [];
          const logTimestampBefore =
            logsBeforeLaunch.length > 0 ? logsBeforeLaunch[0].lastModified : 0;
          const result = launchPrivateServerTarget
            ? await api.launchPrivateServer(
                account.cookie!,
                launchPlaceId,
                launchPrivateServerTarget,
                installPath,
              )
            : await api.launchGame(
                account.cookie!,
                launchPlaceId,
                launchJobId,
                launchFriendId,
                installPath,
              );
          if (!result.success) throw new Error("Roblox did not start.");
          setAccounts((prev) =>
            prev.map((saved) =>
              saved.id === account.id && saved.userId === account.userId
                ? { ...saved, lastActive: new Date().toISOString() }
                : saved,
            ),
          );
          showNotification(
            `Launched successfully for ${account.displayName}`,
            "success",
          );
          launchedAny = true;
          if (checkLocation) {
            const pollForServerLocation = async () => {
              const maxAttempts = 15;
              const pollInterval = 2000;
              for (let attempt = 0; attempt < maxAttempts; attempt++) {
                await new Promise((r) => setTimeout(r, pollInterval));
                try {
                  const currentLogs = await api.getLogs();
                  const newLog = currentLogs.find(
                    (log) =>
                      log.lastModified > logTimestampBefore &&
                      log.serverIp &&
                      log.placeId === String(launchPlaceId),
                  );
                  if (newLog?.serverIp) {
                    const region = await api.getRegionFromAddress(
                      newLog.serverIp,
                    );
                    if (region && region !== "Unknown" && region !== "Failed") {
                      addTrayNotification({
                        type: "info",
                        title: "Server Location",
                        message: `Connected to server in ${region}`,
                        gameInfo: {
                          name: `Place ${launchPlaceId}`,
                          placeId: String(launchPlaceId),
                        },
                      });
                      if ("Notification" in window) {
                        if (Notification.permission === "granted") {
                          new Notification("Server Location", {
                            body: `Connected to server in ${region}`,
                            icon: notificationIcon,
                          });
                        } else if (Notification.permission !== "denied") {
                          Notification.requestPermission().then(
                            (permission) => {
                              if (permission === "granted") {
                                new Notification("Server Location", {
                                  body: `Connected to server in ${region}`,
                                  icon: notificationIcon,
                                });
                              }
                            },
                          );
                        }
                      }
                    }
                    return;
                  }
                } catch (pollError) {
                  console.warn("Error polling for server location:", pollError);
                }
              }
              console.warn("Timed out waiting for server location from logs");
            };
            pollForServerLocation();
          }
        } catch (e: any) {
          console.error(
            `Failed to launch for ${account.displayName}`,
            e instanceof Error ? e.message : String(e),
          );
          showNotification(
            `Failed to launch for ${account.displayName}: ${e.message}`,
            "error",
          );
        }
      };
      for (const account of accountsWithCookie) {
        await launchOneAccount(account);
      }
      if (launchedAny) {
        window.setTimeout(() => {
          refreshRecentlyPlayed();
        }, 4000);
      }
    } catch (error) {
      console.error(
        "Launch error:",
        error instanceof Error ? error.message : String(error),
      );
      showNotification(
        error instanceof Error ? error.message : "Launch failed.",
        "error",
      );
    } finally {
      launchInProgressRef.current = false;
    }
  };
  const installations = useInstallations();
  const uniqueInstallations = useMemo(() => {
    const seen = new Set<string>();
    return installations.filter((installation) => {
      const normalizedPath = installation.path.trim().toLowerCase();
      if (!normalizedPath || seen.has(normalizedPath)) return false;
      seen.add(normalizedPath);
      return true;
    });
  }, [installations]);
  const handleLaunch = useCallback(
    (config: JoinConfig) => {
      if (!config.accountId && accountScope.length === 0) {
        showNotification(
          "Select an account or set a primary account to launch a game",
          "warning",
        );
        return;
      }
      const launchConfig =
        !config.accountId && usesPrimaryAccount && primaryAccount
          ? { ...config, accountId: primaryAccount.id }
          : config;
      const defaultInstallPath = settings.defaultInstallationPath?.trim();
      const singleInstallationPath =
        uniqueInstallations.length === 1
          ? uniqueInstallations[0]?.path
          : undefined;
      if (defaultInstallPath) {
        performLaunch(launchConfig, defaultInstallPath);
        return;
      }
      if (uniqueInstallations.length <= 1) {
        performLaunch(launchConfig, singleInstallationPath);
        return;
      }
      setAvailableInstallations(uniqueInstallations);
      setPendingLaunchConfig(launchConfig);
      closeModal("join");
      openModal("instanceSelection");
    },
    [
      accountScope.length,
      primaryAccount,
      usesPrimaryAccount,
      showNotification,
      settings.defaultInstallationPath,
      uniqueInstallations,
      performLaunch,
      setAvailableInstallations,
      setPendingLaunchConfig,
      closeModal,
      openModal,
    ],
  );
  const handleCommandPaletteLaunchGame = useCallback(
    (method: JoinMethod, target: string) => {
      handleLaunch({ method, target });
    },
    [handleLaunch],
  );
  const handleInstanceSelect = useCallback(
    (path?: string) => {
      closeModal("instanceSelection");
      if (pendingLaunchConfig) {
        performLaunch(pendingLaunchConfig, path);
        setPendingLaunchConfig(null);
      } else if (batchLaunchCallback) {
        batchLaunchCallback(path);
        setBatchLaunchCallback(null);
      }
    },
    [closeModal, pendingLaunchConfig, performLaunch, batchLaunchCallback],
  );
  const handleBatchLaunchRequest = useCallback(
    (callback: (path?: string) => void) => {
      const defaultInstallPath = settings.defaultInstallationPath?.trim();
      const singleInstallationPath =
        uniqueInstallations.length === 1
          ? uniqueInstallations[0]?.path
          : undefined;
      if (defaultInstallPath) {
        callback(defaultInstallPath);
        return;
      }
      if (uniqueInstallations.length <= 1) {
        callback(singleInstallationPath);
        return;
      }
      setAvailableInstallations(uniqueInstallations);
      setBatchLaunchCallback(() => callback);
      openModal("instanceSelection");
    },
    [
      settings.defaultInstallationPath,
      uniqueInstallations,
      setAvailableInstallations,
      openModal,
    ],
  );
  const handleFriendJoin = useCallback(
    (placeId: string | number, jobId?: string, userId?: string | number) => {
      const placeTarget =
        typeof placeId === "number" ? placeId.toString() : placeId;
      let config: JoinConfig;
      if (userId) {
        config = {
          method: JoinMethod.Friend,
          target: `${userId}:${placeTarget}`,
        };
      } else if (jobId) {
        config = {
          method: JoinMethod.JobId,
          target: `${placeTarget}:${jobId}`,
        };
      } else {
        config = { method: JoinMethod.PlaceId, target: placeTarget };
      }
      handleLaunch(config);
    },
    [handleLaunch],
  );
  const handleBulkOpenBrowsers = useCallback(() => {
    if (selectedIds.size === 0) return;
    const selectedAccounts = accounts.filter((account) =>
      selectedIds.has(account.id),
    );
    const accountsWithCookies = selectedAccounts.filter(
      (account) => account.cookie,
    );
    const missingCookies = selectedAccounts.filter(
      (account) => !account.cookie,
    );
    if (missingCookies.length > 0) {
      showNotification(
        `Skipping ${missingCookies.length} account${missingCookies.length === 1 ? "" : "s"} without a valid cookie`,
        "warning",
      );
    }
    if (accountsWithCookies.length === 0) return;
    void (async () => {
      const results = await Promise.allSettled(
        accountsWithCookies.map(async (account, index) => {
          if (index > 0)
            await new Promise((resolve) => setTimeout(resolve, index * 200));
          await api.openBrowserWithAccount(
            account.id,
            "https://www.roblox.com/home",
          );
          setAccounts(
            (prev) =>
              prev.map((a) =>
                a.id === account.id
                  ? { ...a, lastActive: new Date().toISOString() }
                  : a,
              ),
            { browserActivity: true },
          );
        }),
      );
      const opened = results.filter(
        (result) => result.status === "fulfilled",
      ).length;
      if (opened > 0)
        showNotification(
          `Opened ${opened} browser window${opened === 1 ? "" : "s"}`,
          "success",
        );
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length > 0)
        showNotification(
          `Could not open ${failures.length} account browser${failures.length === 1 ? "" : "s"}: ${browserAuthError(failures[0].reason, "Reopen the browser and try again.")}`,
          "error",
        );
    })();
  }, [accounts, selectedIds, setAccounts, showNotification]);
  const handleBulkCopyCookies = useCallback(async () => {
    const selectedAccounts = accounts.filter(
      (account) => selectedIds.has(account.id) && account.cookie,
    );
    if (!selectedAccounts.length) {
      showNotification(
        "No accounts with saved sign-ins are selected",
        "warning",
      );
      return;
    }
    try {
      const cookies = await api.exportCookies(
        selectedAccounts.map((account) => account.id),
      );
      await navigator.clipboard.writeText(cookies);
      showNotification(
        `Copied sign-in cookies for ${selectedAccounts.length} accounts`,
        "success",
      );
    } catch (error) {
      showNotification(
        error instanceof Error ? error.message : "Cookie export failed",
        "error",
      );
    }
  }, [accounts, selectedIds, showNotification]);
  const handleBulkRemove = useCallback(() => {
    if (selectedIds.size === 0) return;
    setRemoveMultipleCount(selectedIds.size);
    setRemoveAccountId(null);
    setRemoveAccountOpen(true);
  }, [selectedIds.size]);
  const handleBulkAddFriend = useCallback(() => {
    if (selectedIds.size === 0) return;
    setBulkActionType("addFriend");
    setBulkActionOpen(true);
  }, [selectedIds.size]);
  const handleBulkJoinGroup = useCallback(() => {
    if (selectedIds.size === 0) return;
    setBulkActionType("joinGroup");
    setBulkActionOpen(true);
  }, [selectedIds.size]);
  const handleChangeDisplayName = useCallback(
    (id: string) => {
      setSelectedIds(new Set([id]));
      openModal("changeDisplayName");
      setActiveMenu(null);
    },
    [openModal, setSelectedIds, setActiveMenu],
  );
  const handleBulkChangeDisplayName = useCallback(() => {
    if (selectedIds.size === 0) return;
    openModal("changeDisplayName");
    setActiveMenu(null);
  }, [openModal, selectedIds, setActiveMenu]);
  const handleBulkActionSubmit = async (targetId: number) => {
    if (selectedIds.size === 0 || !bulkActionType) return;
    setIsBulkActionProcessing(true);
    const selectedAccounts = accounts.filter((account) =>
      selectedIds.has(account.id),
    );
    const missingCookies = selectedAccounts.filter(
      (account) => !account.cookie,
    );
    if (missingCookies.length > 0) {
      showNotification(
        `Skipping ${missingCookies.length} account${missingCookies.length === 1 ? "" : "s"} without a valid cookie`,
        "warning",
      );
    }
    let successCount = 0;
    let failCount = 0;
    for (const account of selectedAccounts) {
      if (!account.cookie) continue;
      try {
        if (bulkActionType === "addFriend") {
          await executeWithRetry(
            bulkOperationLimiter,
            () => api.sendFriendRequest(account.cookie!, targetId),
            {
              retryCondition: isRateLimitError,
              maxAttempts: 20,
              initialDelayMs: 5000,
              maxDelayMs: 60000,
            },
          );
        } else if (bulkActionType === "joinGroup") {
          await executeWithRetry(
            bulkOperationLimiter,
            () => api.joinGroup(account.cookie!, targetId),
            {
              retryCondition: isRateLimitError,
              maxAttempts: 20,
              initialDelayMs: 5000,
              maxDelayMs: 60000,
            },
          );
        }
        successCount++;
        await sleep(1000);
      } catch (error) {
        console.error(
          `Failed bulk ${bulkActionType} for`,
          account.username,
          error,
        );
        failCount++;
      }
    }
    setIsBulkActionProcessing(false);
    setBulkActionOpen(false);
    setBulkActionType(null);
    const actionName =
      bulkActionType === "addFriend"
        ? "Friend requests sent"
        : "Group join requests sent";
    if (failCount === 0) {
      showNotification(
        `Success: ${actionName} from ${successCount} account${successCount === 1 ? "" : "s"}`,
        "success",
      );
    } else {
      showNotification(
        `Completed: ${actionName} from ${successCount} account${successCount === 1 ? "" : "s"}. Failed: ${failCount}`,
        "warning",
      );
    }
  };
  const handleIndividualRemove = useCallback(
    (id: string) => {
      setRemoveAccountId(id);
      setRemoveAccountOpen(true);
      setActiveMenu(null);
    },
    [setActiveMenu],
  );
  const handleEditNote = useCallback(
    (id: string) => {
      const account = accounts.find((a) => a.id === id);
      if (account) {
        setEditingNoteAccounts([account]);
      }
      setActiveMenu(null);
    },
    [accounts],
  );
  const handleBulkEditNote = useCallback(() => {
    const selected = accounts.filter((a) => selectedIds.has(a.id));
    if (selected.length > 0) {
      setEditingNoteAccounts(selected);
    }
    setActiveMenu(null);
  }, [accounts, selectedIds]);
  const handleSaveNote = useCallback(
    (accountIds: string[], newNote: string) => {
      const idsSet = new Set(accountIds);
      setAccounts((prev) =>
        prev.map((acc) =>
          idsSet.has(acc.id) ? { ...acc, notes: newNote } : acc,
        ),
      );
      setEditingNoteAccounts(null);
    },
    [setAccounts],
  );
  const refreshSavedAccount = async (account: Account) => {
    const rawCredential = await api.openRobloxLoginWindow();
    if (!rawCredential) throw new Error("LOGIN_WINDOW_CLOSED");
    const credential = normalizeImportCredential(rawCredential);
    const verified = await api.validateCookie(credential);
    if (String(verified.id) !== account.userId) {
      throw new Error("Roblox signed in to a different account.");
    }
    return addAccount(
      {
        ...account,
        cookie: credential,
        username: verified.name,
        displayName: verified.displayName,
      },
      { mode: "refresh", expectedAccountId: account.id },
    );
  };
  const handleReauth = async (id: string) => {
    setActiveMenu(null);
    const account = accounts.find((entry) => entry.id === id);
    if (!account) return;
    showNotification(
      settings.privacyMode
        ? "Please sign in to the selected account."
        : browserSignInPrompt(
            account.username,
            "Please sign in to the selected account.",
          ),
      "info",
    );
    try {
      await refreshSavedAccount(account);
      showNotification("Saved sign-in refreshed", "success");
    } catch (error) {
      if (isRobloxLoginCancelled(error)) {
        showNotification("Login window closed", "warning");
        return;
      }
      showNotification(
        browserAuthError(
          error,
          "Could not refresh the saved sign-in. Try again.",
        ),
        "error",
      );
    }
  };
  const handleBulkReauth = async () => {
    setActiveMenu(null);
    const targets = accounts.filter((account) => selectedIds.has(account.id));
    if (targets.length === 0) return;
    showNotification(`Refreshing ${targets.length} saved sign-ins...`, "info");
    let successCount = 0;
    let failCount = 0;
    for (const account of targets) {
      showNotification(
        settings.privacyMode
          ? "Please sign in to the next selected account."
          : browserSignInPrompt(
              account.username,
              "Please sign in to the next selected account.",
            ),
        "info",
      );
      try {
        await refreshSavedAccount(account);
        successCount++;
      } catch (error) {
        if (isRobloxLoginCancelled(error)) {
          showNotification(
            "Login window closed. Stopping bulk re-auth.",
            "warning",
          );
          break;
        }
        failCount++;
      }
    }
    if (successCount > 0) {
      showNotification(`Refreshed ${successCount} saved sign-ins.`, "success");
    }
    if (failCount > 0) {
      showNotification(
        `Could not refresh ${failCount} saved sign-ins.`,
        "error",
      );
    }
  };
  const handleOpenBrowserHome = async (id: string) => {
    const account = accounts.find((a) => a.id === id);
    if (!account) {
      showNotification("Account not found", "error");
      setActiveMenu(null);
      return;
    }
    try {
      await api.openBrowserWithAccount(id, "https://www.roblox.com/home");
      setAccounts(
        (prev) =>
          prev.map((a) =>
            a.id === id ? { ...a, lastActive: new Date().toISOString() } : a,
          ),
        { browserActivity: true },
      );
      showNotification("Opened the Roblox account browser", "success");
    } catch (error) {
      showNotification(
        `Could not open account browser: ${browserAuthError(error, "Reopen the browser and try again.")}`,
        "error",
      );
    }
    setActiveMenu(null);
  };
  const handleOpenBrowserCustom = useCallback(
    (id: string) => {
      setBrowserCustomAccountIds(new Set([id]));
      setShowBrowserCustomDialog(true);
      setActiveMenu(null);
    },
    [setActiveMenu],
  );
  const handleBulkOpenBrowserCustom = useCallback(() => {
    if (selectedIds.size === 0) return;
    setBrowserCustomAccountIds(new Set(selectedIds));
    setShowBrowserCustomDialog(true);
    setActiveMenu(null);
  }, [selectedIds, setActiveMenu]);
  const handleBrowserCustomUrlSubmit = async () => {
    if (
      !browserCustomUrl.trim() ||
      !browserCustomAccountIds ||
      browserCustomAccountIds.size === 0
    )
      return;
    let finalUrl = browserCustomUrl.trim();
    if (!finalUrl.startsWith("http://") && !finalUrl.startsWith("https://")) {
      finalUrl = "https://" + finalUrl;
    }
    const selectedAccounts = accounts.filter(
      (a) => browserCustomAccountIds.has(a.id) && a.cookie,
    );
    if (selectedAccounts.length === 0) {
      showNotification("No valid accounts found to open", "error");
      return;
    }
    setShowBrowserCustomDialog(false);
    setBrowserCustomUrl("");
    setBrowserCustomAccountIds(null);
    const results = await Promise.allSettled(
      selectedAccounts.map(async (acc, index) => {
        if (index > 0) await new Promise((r) => setTimeout(r, index * 200));
        await api.openBrowserWithAccount(acc.id, finalUrl);
        setAccounts(
          (prev) =>
            prev.map((a) =>
              a.id === acc.id
                ? { ...a, lastActive: new Date().toISOString() }
                : a,
            ),
          { browserActivity: true },
        );
      }),
    );
    const successCount = results.filter((r) => r.status === "fulfilled").length;
    if (successCount > 0) {
      showNotification(
        `Opened the Roblox address for ${successCount} account${successCount === 1 ? "" : "s"}`,
        "success",
      );
    }
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length > 0) {
      showNotification(
        `Could not open ${failures.length} account browser${failures.length === 1 ? "" : "s"}: ${browserAuthError(failures[0].reason, "Reopen the browser and try again.")}`,
        "error",
      );
    }
  };
  const handleGetCookie = async (id: string) => {
    const account = accounts.find((a) => a.id === id);
    if (!account) {
      showNotification("Account not found", "error");
      return;
    }
    if (account.cookie) {
      try {
        await navigator.clipboard.writeText(
          await api.exportCookies([account.id]),
        );
        showNotification(
          `Cookie copied for ${account.displayName || account.username}`,
          "success",
        );
      } catch (error) {
        console.error(
          "Failed to copy cookie:",
          error instanceof Error ? error.message : String(error),
        );
        showNotification("Failed to copy cookie to clipboard", "error");
      }
    } else {
      showNotification(
        `No cookie available for ${account.displayName || account.username}`,
        "warning",
      );
    }
  };
  const handleGetCookies = async () => {
    const selectedAccounts = accounts.filter(
      (account) => selectedIds.has(account.id) && account.cookie,
    );
    if (!selectedAccounts.length) {
      showNotification(
        "No accounts with saved sign-ins are selected",
        "warning",
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(
        await api.exportCookies(selectedAccounts.map((account) => account.id)),
      );
      showNotification(
        `Copied sign-in cookies for ${selectedAccounts.length} accounts`,
        "success",
      );
    } catch (error) {
      showNotification(
        error instanceof Error ? error.message : "Cookie export failed",
        "error",
      );
    }
  };
  const handleAddAccount = async (
    cookie: string,
    importedVia?: "browser" | "cookie" | "cookielist",
    options: AccountImportOptions = {},
  ) => {
    try {
      throwIfImportCancelled(options.signal);
      const actualCookieValue = normalizeImportCredential(cookie);
      const data = await api.validateCookie(actualCookieValue);
      throwIfImportCancelled(options.signal);
      let avatarUrl = "";
      let premiumStatus = false;
      let status = AccountStatus.Offline;
      if (options.mode !== "refresh") {
        avatarUrl = await api.getAvatarUrl(String(data.id)).catch(() => "");
        throwIfImportCancelled(options.signal);
        try {
          const details = await api.getExtendedUserDetails(
            actualCookieValue,
            Number(data.id),
          );
          premiumStatus = details?.isPremium ?? false;
        } catch {
          // Optional profile details must not prevent a verified sign-in from being saved.
        }
        throwIfImportCancelled(options.signal);
        try {
          const statusData = await api.getAccountStatus(actualCookieValue);
          if (statusData)
            status = mapPresenceToStatus(statusData.userPresenceType);
        } catch {
          // Presence can be refreshed after import.
        }
      }
      throwIfImportCancelled(options.signal);
      const newAccount: Account = {
        id: String(data.id),
        displayName: data.displayName,
        username: data.name,
        userId: String(data.id),
        cookie: actualCookieValue,
        cookieInvalid: false,
        status,
        importedVia: importedVia || "cookie",
        avatarUrl,
        isPremium: premiumStatus,
        lastActive: isActiveStatus(status) ? new Date().toISOString() : "",
        robuxBalance: 0,
        friendCount: 0,
        followerCount: 0,
        followingCount: 0,
        notes: "",
        joinDate: data.created,
        age: data.age,
      };
      const freshAccounts =
        queryClient.getQueryData<Account[]>(queryKeys.accounts.list()) || [];
      const isFirstAccount = freshAccounts.length === 0;
      const result = await addAccount(newAccount, options);
      const currentPrimary = queryClient.getQueryData<{
        primaryAccountId?: string;
      }>(queryKeys.settings.snapshot())?.primaryAccountId;
      if (
        result.kind === "added" &&
        isFirstAccount &&
        !currentPrimary &&
        !options.signal?.aborted
      ) {
        updateSettings({ primaryAccountId: result.accountId });
      }
      if (importedVia !== "cookielist" && !options.signal?.aborted) {
        showNotification(
          result.kind === "updated"
            ? "Saved sign-in refreshed"
            : importedVia === "browser" || settings.privacyMode
              ? "Account added successfully"
              : `Successfully added account: ${result.displayName}`,
          "success",
        );
      }
      return result;
    } catch (error) {
      if (
        importedVia !== "browser" &&
        !(error instanceof Error && error.name === "AbortError")
      )
        console.error(
          "Account import failed:",
          error instanceof Error ? error.message : String(error),
        );
      throw error;
    }
  };
  if (!isInitialized || isLoadingAccounts) {
    return (
      <div className="relative flex h-screen w-full flex-col items-center justify-center gap-5 overflow-hidden bg-[var(--color-app-bg)] font-sans text-[var(--color-text-muted)]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(var(--accent-color-rgb),0.12),transparent_65%)]" />
        <SentraLogo className="relative h-14 w-14 animate-pulse-subtle drop-shadow-[0_0_24px_var(--accent-color-glow)]" />
        <LoadingSpinner size="lg" label="Loading..." />
        <FullscreenGateExit />
      </div>
    );
  }
  return (
    <div
      id="app-container"
      data-radius={contentRadius}
      data-nav-border={navBorderStyle}
      data-density={uiDensity}
      data-blur={blurIntensity}
      data-icon-weight={iconWeight}
      data-motion={motionSpeed}
      data-font-weight={fontWeight}
      className={`flex h-screen w-full bg-[var(--color-app-bg)] text-[var(--color-text-muted)] font-sans overflow-hidden overflow-x-hidden selection:bg-[var(--accent-color-soft)] selection:text-[var(--color-text-primary)] ${settings.privacyMode ? "privacy-mode" : ""} ${navLayout === "topbar" ? "flex-col" : "flex-row"}`}
      onFocusCapture={({ target, currentTarget }) => {
        if (
          target instanceof HTMLElement &&
          currentTarget.contains(target) &&
          !target.hasAttribute("data-fullscreen-exit")
        ) {
          lastWorkspaceFocus.current = target;
        }
      }}
    >
      {navLayout === "sidebar" ? (
        <Sidebar
          sidebarWidth={sidebarWidth}
          isResizing={isResizing}
          sidebarRef={sidebarRef}
          onResizeStart={() => setIsResizing(true)}
          selectedAccounts={selectedAccounts}
          primaryAccount={primaryAccount}
          selectedAccount={contextAccount}
          showProfileCard={settings.showSidebarProfileCard}
          privacyMode={settings.privacyMode}
          tabOrder={sidebarTabOrder}
          hiddenTabs={sidebarHiddenTabs}
        />
      ) : (
        <TopNav
          selectedAccounts={selectedAccounts}
          primaryAccount={primaryAccount}
          selectedAccount={contextAccount}
          showProfileCard={settings.showSidebarProfileCard}
          privacyMode={settings.privacyMode}
          tabOrder={sidebarTabOrder}
          hiddenTabs={sidebarHiddenTabs}
          fullscreenActive={fullscreenActive}
          onOpenCommandPalette={openCommandPalette}
          onOpenTransactions={() => navigateToTab("Transactions")}
          onOpenUserProfile={handleCommandPaletteViewProfile}
        />
      )}

      <main
        ref={mainContent}
        tabIndex={-1}
        className="flex-1 flex flex-col min-h-0 min-w-0 h-full relative overflow-hidden text-[var(--color-text-secondary)] bg-transparent"
        style={{ zIndex: 3 }}
      >
        {navLayout === "sidebar" && (
          <div
            data-tauri-drag-region
            className="h-[45px] bg-[var(--color-titlebar)] flex-shrink-0 w-full border-b border-[var(--color-border)] flex items-center justify-end"
            style={{
              paddingRight: isMac || fullscreenActive ? "16px" : "138px",
            }}
          >
            <div className="flex items-center mr-2 gap-2">
              <FullscreenExitButton />
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  openCommandPalette();
                }}
                className="relative p-2 rounded-md transition-all hover:bg-[var(--color-surface-hover)] text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                title="Search (Ctrl+K)"
              >
                <Search className="h-4 w-4" />
              </button>
              <NotificationTray
                onOpenUserProfile={handleCommandPaletteViewProfile}
              />
              {!isMac && !fullscreenActive && (
                <div className="w-px h-5 bg-[var(--color-border)] mx-2" />
              )}
            </div>
          </div>
        )}

        <div className="flex-1 flex flex-col h-full min-h-0 w-full relative tab-transition-surface">
          <div
            className={`flex-1 overflow-hidden h-full flex flex-col ${
              ["Accounts", "Groups", "Settings", "Profile", "Friends"].includes(
                activeTab,
              )
                ? "glass-panel-main rounded-none"
                : ""
            }`}
          >
            <ErrorBoundary variant="panel" resetKey={activeTab}>
              {(() => {
                switch (activeTab) {
                  case "Accounts":
                    return (
                      <AccountsTab
                        accounts={accounts}
                        onAccountsChange={setAccounts}
                        allowMultipleInstances={multiInstanceAllowed}
                        privacyMode={settings.privacyMode}
                        onBatchLaunchRequest={handleBatchLaunchRequest}
                      />
                    );
                  case "Profile":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        {contextAccount ? (
                          <ProfileTab
                            account={contextAccount}
                            privacyMode={settings.privacyMode}
                            onJoinGame={handleFriendJoin}
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center h-full text-[var(--color-text-muted)]">
                            <p>Select an account to view profile</p>
                          </div>
                        )}
                      </Suspense>
                    );
                  case "Friends":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <FriendsTab
                          selectedAccount={contextAccount}
                          onFriendJoin={handleFriendJoin}
                        />
                      </Suspense>
                    );
                  case "Groups":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <GroupsTab selectedAccount={contextAccount} />
                      </Suspense>
                    );
                  case "Games":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <GamesTab
                          onGameSelect={setSelectedGame}
                          launchAccountCount={accountScope.length}
                          usesPrimaryAccount={usesPrimaryAccount}
                        />
                      </Suspense>
                    );
                  case "Catalog":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <CatalogTab
                          onItemSelect={handleCommandPaletteViewAccessory}
                          onCreatorSelect={(creatorId) =>
                            setQuickProfileUserId(String(creatorId))
                          }
                          cookie={lookupAccount?.cookie}
                        />
                      </Suspense>
                    );
                  case "Inventory":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <InventoryTab account={contextAccount} />
                      </Suspense>
                    );
                  case "Transactions":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <TransactionsTab accounts={accountScope} />
                      </Suspense>
                    );
                  case "Logs":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <LogsTab privacyMode={settings.privacyMode} />
                      </Suspense>
                    );
                  case "Avatar":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <AvatarTab account={contextAccount} />
                      </Suspense>
                    );
                  case "Install":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <InstallTab />
                      </Suspense>
                    );
                  case "Watcher":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <WatcherTab
                          privacyMode={settings.privacyMode}
                          onBatchLaunchRequest={handleBatchLaunchRequest}
                        />
                      </Suspense>
                    );
                  case "Sniper":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <SniperTab
                          accountId={
                            contextAccount?.id ??
                            (selectedAccounts.length ||
                            settings.primaryAccountId
                              ? null
                              : undefined)
                          }
                        />
                      </Suspense>
                    );
                  case "Generator":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <GeneratorTab />
                      </Suspense>
                    );
                  case "Macro":
                    return (
                      <Suspense fallback={<LoadingSpinnerFullPage />}>
                        <MacroTab
                          accounts={accounts}
                          accountId={contextAccount?.id}
                          selectedAccountIds={accountScope.map(
                            (account) => account.id,
                          )}
                          privacyMode={settings.privacyMode}
                        />
                      </Suspense>
                    );
                  case "Settings":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <SettingsTab
                          accounts={accounts}
                          settings={settings}
                          loadStatus={settingsLoadStatus}
                          onRetryLoading={() => void retrySettings()}
                          onUpdateSettings={updateSettings}
                        />
                      </Suspense>
                    );
                  case "AccountSettings":
                    return (
                      <Suspense
                        fallback={
                          <div className="flex h-full items-center justify-center">
                            <LoadingSpinner size="lg" label="Loading..." />
                          </div>
                        }
                      >
                        <AccountSettingsTab
                          account={contextAccount}
                          privacyMode={settings.privacyMode}
                        />
                      </Suspense>
                    );
                  default:
                    return null;
                }
              })()}
            </ErrorBoundary>
          </div>
        </div>
      </main>

      <JoinModal
        isOpen={modals.join}
        onClose={() => closeModal("join")}
        onLaunch={handleLaunch}
        selectedCount={accountScope.length}
        usesPrimaryAccount={usesPrimaryAccount}
      />

      <AddAccountModal
        isOpen={modals.addAccount}
        onClose={() => closeModal("addAccount")}
        onAdd={handleAddAccount}
      />

      <EditNoteModal
        isOpen={!!editingNoteAccounts}
        onClose={() => setEditingNoteAccounts(null)}
        onSave={handleSaveNote}
        accounts={editingNoteAccounts}
        privacyMode={settings.privacyMode}
      />

      <Suspense fallback={null}>
        <UniversalProfileModal
          isOpen={!!infoAccount}
          onClose={() => setInfoAccount(null)}
          userId={infoAccount?.userId || null}
          selectedAccount={infoAccount}
          privacyMode={settings.privacyMode}
          initialData={{
            name: infoAccount?.username,
            displayName: infoAccount?.displayName,
            status: infoAccount?.status,
            headshotUrl: infoAccount?.avatarUrl,
          }}
        />
      </Suspense>

      <Suspense fallback={null}>
        <GameDetailsModal
          key={contextAccount?.id ?? "no-account"}
          lookupAccount={lookupAccount}
          isOpen={!!selectedGame}
          onClose={() => setSelectedGame(null)}
          onLaunch={handleLaunch}
          game={selectedGame}
          account={contextAccount}
          launchAccount={contextAccount}
          privacyMode={settings.privacyMode}
        />
      </Suspense>

      <TwoFactorModal />

      {/* Don't retain the address in an exit animation once authentication starts. */}
      {showBrowserCustomDialog && (
        <motion.div
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-overlay"
          onClick={() => {
            setShowBrowserCustomDialog(false);
            setBrowserCustomUrl("");
            setBrowserCustomAccountIds(null);
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="browser-open-link-title"
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-[var(--color-surface-strong)] border border-[var(--color-border)] rounded-lg p-6 w-96 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setShowBrowserCustomDialog(false);
                setBrowserCustomUrl("");
                setBrowserCustomAccountIds(null);
              }
            }}
          >
            <h2
              id="browser-open-link-title"
              className="text-lg font-semibold mb-4 text-[var(--color-text-primary)]"
            >
              Open Link
            </h2>
            <input
              type="text"
              aria-label="Roblox URL"
              value={browserCustomUrl}
              onChange={(e) => setBrowserCustomUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleBrowserCustomUrlSubmit();
                }
              }}
              placeholder="Enter a Roblox URL (e.g., www.roblox.com/home)"
              className="w-full px-3 py-2 border border-[var(--color-border)] rounded-md bg-[var(--color-surface)] text-[var(--color-text-primary)] placeholder-[var(--color-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-color)] mb-4"
              autoFocus
            />
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => {
                  setShowBrowserCustomDialog(false);
                  setBrowserCustomUrl("");
                  setBrowserCustomAccountIds(null);
                }}
                className="px-4 py-2 rounded-md border border-[var(--color-border)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleBrowserCustomUrlSubmit}
                disabled={!browserCustomUrl.trim()}
                className="px-4 py-2 rounded-md bg-[var(--accent-color)] text-[var(--accent-color-foreground)] hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Open
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}

      <InstanceSelectionModal
        isOpen={modals.instanceSelection}
        onClose={() => {
          closeModal("instanceSelection");
          setPendingLaunchConfig(null);
        }}
        onSelect={handleInstanceSelect}
        installations={availableInstallations}
      />

      <Suspense fallback={null}>
        <UniversalProfileModal
          isOpen={!!quickProfileUserId}
          onClose={() => setQuickProfileUserId(null)}
          userId={quickProfileUserId}
          selectedAccount={lookupAccount}
          privacyMode={settings.privacyMode}
          initialData={null}
        />
      </Suspense>

      <Suspense fallback={null}>
        <AccessoryDetailsModal
          isOpen={!!commandPaletteAccessory}
          onClose={() => setCommandPaletteAccessory(null)}
          assetId={commandPaletteAccessory?.id || null}
          itemType={
            commandPaletteAccessory?.itemType === "Bundle" ? "Bundle" : "Asset"
          }
          account={lookupAccount}
          initialData={
            commandPaletteAccessory
              ? {
                  name: commandPaletteAccessory.name,
                  imageUrl: commandPaletteAccessory.imageUrl || "",
                }
              : undefined
          }
        />
      </Suspense>

      <AnimatePresence>
        {isCommandPaletteOpen && (
          <Suspense fallback={null}>
            <ErrorBoundary onDismiss={useCommandPaletteStore.getState().close}>
              <CommandPalette
                primaryAccount={primaryAccount}
                privacyMode={settings.privacyMode}
                onViewProfile={handleCommandPaletteViewProfile}
                onLaunchGame={handleCommandPaletteLaunchGame}
                onViewAccessory={handleCommandPaletteViewAccessory}
                onCopyCookie={handleGetCookie}
                onRemoveAccount={handleIndividualRemove}
              />
            </ErrorBoundary>
          </Suspense>
        )}
      </AnimatePresence>

      <ContextMenu
        activeMenu={activeMenu}
        accounts={accounts}
        selectedIds={selectedIds}
        onViewDetails={setInfoAccount}
        onEditNote={handleEditNote}
        onReauth={handleReauth}
        onOpenBrowserHome={handleOpenBrowserHome}
        onOpenBrowserCustom={handleOpenBrowserCustom}
        onGetCookie={handleGetCookie}
        onRemove={handleIndividualRemove}
        onBulkOpenBrowsers={handleBulkOpenBrowsers}
        onBulkCopyCookies={handleBulkCopyCookies}
        onBulkRemove={handleBulkRemove}
        onBulkOpenBrowserCustom={handleBulkOpenBrowserCustom}
        onBulkEditNote={handleBulkEditNote}
        onBulkReauth={handleBulkReauth}
        onChangeDisplayName={handleChangeDisplayName}
        onBulkChangeDisplayName={handleBulkChangeDisplayName}
        onClose={() => setActiveMenu(null)}
      />

      <AlertDialog
        isOpen={removeAccountOpen}
        onClose={() => {
          setRemoveAccountOpen(false);
          setRemoveAccountId(null);
          setRemoveMultipleCount(0);
        }}
        title={
          removeAccountId
            ? "Remove Account"
            : `Remove ${removeMultipleCount} Accounts`
        }
        message={
          removeAccountId
            ? "Are you sure you want to remove this account? This action cannot be undone."
            : `Are you sure you want to remove ${removeMultipleCount} account${removeMultipleCount !== 1 ? "s" : ""}? This action cannot be undone.`
        }
        type="confirm"
        confirmText="Remove"
        cancelText="Cancel"
        onConfirm={() => {
          if (removeAccountId) {
            setAccounts((prev) =>
              prev.filter((acc) => acc.id !== removeAccountId),
            );
            if (selectedIds.has(removeAccountId)) {
              const newSet = new Set(selectedIds);
              newSet.delete(removeAccountId);
              setSelectedIds(newSet);
            }
          } else if (removeMultipleCount > 0) {
            setAccounts((prev) =>
              prev.filter((acc) => !selectedIds.has(acc.id)),
            );
            setSelectedIds(new Set());
          }
          setRemoveAccountId(null);
          setRemoveMultipleCount(0);
        }}
        isDangerous
      />

      {bulkActionType && (
        <BulkActionModal
          isOpen={bulkActionOpen}
          onClose={() => {
            setBulkActionOpen(false);
            setBulkActionType(null);
          }}
          actionType={bulkActionType}
          onSubmit={handleBulkActionSubmit}
          isProcessing={isBulkActionProcessing}
          selectedCount={selectedIds.size}
        />
      )}

      <SnackbarContainer />

      <AnimatePresence>
        {!hasCompletedOnboarding && <OnboardingScreen />}
      </AnimatePresence>

      {settings.snowfall && <Snowfall />}

      <ThemeEffects />
    </div>
  );
};
export default App;
