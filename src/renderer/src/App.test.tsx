import { DEFAULT_SIDEBAR_TAB_ORDER } from "@shared/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { api } from "./api";
import type { NativeEvent } from "./api/native";
import ErrorBoundary from "./components/ErrorBoundary";
import NativeRoot from "./components/NativeRoot";
import VaultSecretDialog from "./components/VaultSecretDialog";
import FullscreenProvider from "./features/fullscreen/FullscreenProvider";
import { useOnboardingStore } from "./features/onboarding";
import { createNativeStore } from "./stores/nativeStore";
import { useUIStore } from "./stores/useUIStore";
import { useSelectionStore } from "./stores/useSelectionStore";
import { useSnackbarStore } from "./features/system/stores/useSnackbarStore";
import { accountFixture, bootstrapFixture } from "./tests/fixtures";
import type { Account, Settings } from "./types";
import { ThemeProvider } from "./theme/ThemeProvider";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  setFullscreen: vi.fn(),
  isFullscreen: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@tauri-apps/api/window", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/window")>()),
  getCurrentWindow: () => ({
    label: "main",
    setFullscreen: mocks.setFullscreen,
    isFullscreen: mocks.isFullscreen,
    isMaximized: async () => false,
    onResized: async () => () => {},
  }),
}));

const listeners = new Map<
  string,
  Set<(event: { payload: NativeEvent }) => void>
>();
const unexpectedRequests: string[] = [];
const reportedErrors: unknown[][] = [];
let storage = bootstrapFixture().storage;
let hasConfig = true;
let queries: QueryClient;
let savedAccounts: Account[] = [];
let settingsOverrides: Partial<Settings> = {};
let openBrowser: (accountId: string) => Promise<null>;
let login: () => Promise<string>;
let accountSaveError: (accounts: Account[]) => unknown;
let nativeFullscreen = false;

beforeEach(() => {
  nativeFullscreen = false;
  mocks.setFullscreen.mockReset().mockImplementation(async (next) => {
    nativeFullscreen = next;
  });
  mocks.isFullscreen
    .mockReset()
    .mockImplementation(async () => nativeFullscreen);
  localStorage.clear();
  useUIStore.setState(useUIStore.getInitialState(), true);
  useOnboardingStore.setState(useOnboardingStore.getInitialState(), true);
  useSelectionStore.setState(useSelectionStore.getInitialState(), true);
  useSnackbarStore.getState().clearAll();
  savedAccounts = [];
  settingsOverrides = {};
  openBrowser = async () => null;
  login = async () => "sentra-session:fixture-login";
  accountSaveError = () => undefined;
  vi.spyOn(api, "getRolimonsItemDetails").mockResolvedValue({
    success: true,
    item_count: 0,
    items: {},
  });
  storage = bootstrapFixture().storage;
  hasConfig = true;
  listeners.clear();
  unexpectedRequests.length = 0;
  reportedErrors.length = 0;
  vi.spyOn(console, "error").mockImplementation((...values) =>
    reportedErrors.push(values),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      unexpectedRequests.push("fetch");
      throw new Error("Network access is disabled in renderer startup tests");
    }),
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  const configuration: Record<string, unknown> = {
    settings: {
      primaryAccountId: null,
      allowMultipleInstances: false,
      multiInstanceMethod: "mutex",
      defaultInstallationPath: null,
      accentColor: "#e05c1a",
      useDynamicAccentColor: false,
      tint: "neutral",
      showSidebarProfileCard: true,
      privacyMode: false,
      sidebarTabOrder: DEFAULT_SIDEBAR_TAB_ORDER,
      sidebarHiddenTabs: [],
      pinCode: null,
    },
    sidebarWidth: 240,
    sidebarCollapsed: false,
    accountsViewMode: "list",
    customFonts: [],
    activeFont: null,
    favoriteGames: [],
    discord: {},
  };
  mocks.invoke.mockImplementation(
    async (command: string, args: Record<string, unknown> = {}) => {
      if (command === "bootstrap") return { ...bootstrapFixture(), storage };
      if (command === "accounts_get") return structuredClone(savedAccounts);
      if (command === "sessions_get") return [];
      if (command === "roblox_browser")
        return openBrowser(String(args.accountId));
      if (command === "roblox_login") return login();
      if (command === "accounts_save") {
        const accounts = args.accounts as Account[];
        const error = accountSaveError(accounts);
        if (error) throw error;
        savedAccounts = structuredClone(accounts);
        return null;
      }
      if (
        command === "config_read" &&
        Object.hasOwn(configuration, String(args.key))
      ) {
        return structuredClone(
          args.key === "settings"
            ? { ...(configuration.settings as Settings), ...settingsOverrides }
            : configuration[String(args.key)],
        );
      }
      if (
        command === "config_write" &&
        Object.hasOwn(configuration, String(args.key))
      ) {
        configuration[String(args.key)] = args.value;
        return;
      }
      if (command === "system_info" && args.kind === "hasConfig")
        return hasConfig;
      if (command === "installation_command" && args.action === "list")
        return [];
      if (command === "discord_command" && args.action === "tab") return;
      if (command === "discord_command" && args.action === "state")
        return {
          isEnabled: false,
          isConnected: false,
          currentGame: null,
          currentTab: null,
          statusMode: "full",
          customStatusText: null,
          accountCount: 0,
        };
      if (command === "system_focus" || command === "vault_activity") return;
      if (command === "vault_status") return storage;
      if (command === "vault_unlock") {
        storage = bootstrapFixture().storage;
        return storage;
      }
      unexpectedRequests.push(`${command}:${JSON.stringify(args)}`);
      throw new Error(
        `Unexpected native command in renderer startup test: ${command}`,
      );
    },
  );
  mocks.listen.mockImplementation(
    async (
      channel: string,
      handler: (event: { payload: NativeEvent }) => void,
    ) => {
      const handlers = listeners.get(channel) ?? new Set();
      handlers.add(handler);
      listeners.set(channel, handlers);
      return () => handlers.delete(handler);
    },
  );
});

it("renders separators between sensible sidebar groups and omits empty groups", async () => {
  settingsOverrides = {
    sidebarTabOrder: [
      "Generator",
      "Profile",
      "AccountSettings",
      "Accounts",
      "Catalog",
    ],
    sidebarHiddenTabs: ["Games", "Catalog", "Inventory", "Transactions"],
  };
  mount();
  await screen.findByRole("button", { name: "Add First Account" });
  const nav = screen.getByRole("navigation");
  expect(within(nav).getAllByRole("separator")).toHaveLength(2);
  expect(
    within(nav)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual([
    "Profile",
    "Accounts",
    "Friends",
    "Groups",
    "Avatar",
    "Generator",
    "Install",
    "Watcher",
    "Sniper",
    "Macro",
    "Logs",
    "Roblox Settings",
    "App Settings",
  ]);
});

it("lets App Settings retry an unavailable settings read without editable defaults", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  let rejectRead!: (error: Error) => void;
  const pendingRead = new Promise<never>((_resolve, reject) => {
    rejectRead = reject;
  });
  let unavailable = true;
  settingsOverrides = { privacyMode: true };
  mocks.invoke.mockImplementation((command, args) => {
    if (unavailable && command === "config_read" && args?.key === "settings") {
      return pendingRead;
    }
    return invoke(command, args);
  });
  mount();
  await screen.findByRole("button", { name: "Add First Account" });
  fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
  expect(
    await screen.findByText("Loading app settings…", {}, { timeout: 5000 }),
  ).toHaveProperty("role", "status");
  expect(screen.queryByRole("switch", { name: "Privacy Mode" })).toBeNull();
  await act(async () =>
    rejectRead(new Error("Settings storage is unavailable")),
  );
  expect(
    await screen.findByText("Could not load app settings."),
  ).toHaveProperty("role", "alert");
  expect(screen.queryByRole("switch", { name: "Privacy Mode" })).toBeNull();
  unavailable = false;
  fireEvent.click(
    screen.getByRole("button", { name: "Retry loading settings" }),
  );
  expect(
    (await screen.findByRole("switch", { name: "Privacy Mode" })).getAttribute(
      "aria-checked",
    ),
  ).toBe("true");
  expect(mocks.invoke).not.toHaveBeenCalledWith(
    "config_write",
    expect.objectContaining({ key: "settings" }),
  );
});

it("reports failed App Settings writes and restores the last saved value", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) => {
    if (command === "config_write" && args?.key === "settings") {
      return Promise.reject(new Error("Settings storage is unavailable"));
    }
    return invoke(command, args);
  });
  mount();
  await screen.findByRole("button", { name: "Add First Account" });
  fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
  const privacy = await screen.findByRole("switch", { name: "Privacy Mode" });
  fireEvent.click(privacy);
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("config_write", {
      key: "settings",
      value: { privacyMode: true },
    }),
  );
  await waitFor(() =>
    expect(
      useSnackbarStore.getState().notifications.map((notice) => notice.message),
    ).toContain("Could not save that settings change. Try again."),
  );
  expect(privacy.getAttribute("aria-checked")).toBe("false");
});

function browserAccounts() {
  savedAccounts = [
    accountFixture({
      joinDate: "2020-01-01",
      isPremium: false,
      avatarUrl: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",
    }),
    accountFixture({
      id: "two",
      userId: "456",
      username: "SecondFixture",
      displayName: "SecondFixture",
      cookie: "sentra-account:two",
      joinDate: "2020-01-01",
      isPremium: false,
      avatarUrl: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",
    }),
  ];
  settingsOverrides = { showSidebarProfileCard: false };
  // Incidental account polling stays offline; the browser facade and native
  // invocation under test are not mocked out.
  vi.spyOn(api, "getVoiceSettings").mockResolvedValue({ isBanned: false });
  vi.spyOn(api, "getBatchAccountStatuses").mockResolvedValue({});
  vi.spyOn(api, "getBatchUserAvatars").mockResolvedValue({});
  vi.spyOn(api, "getFriends").mockResolvedValue([]);
}

it.each([false, true])(
  "opens Home from the main account menu and reports native failure (failure=%s)",
  async (failure) => {
    browserAccounts();
    if (failure)
      openBrowser = async () => {
        throw {
          code: "AUTHENTICATION",
          message:
            "The saved sign-in belongs to a different account. The saved account was not changed.",
        };
      };
    mount();
    const account = await screen.findByRole("checkbox", {
      name: "Select FixtureAccount",
    });
    fireEvent.contextMenu(account);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open Home" }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("roblox_browser", {
        accountId: "one",
        url: "https://www.roblox.com/home",
      }),
    );
    await waitFor(() =>
      expect(
        useSnackbarStore
          .getState()
          .notifications.some((notice) =>
            failure
              ? notice.type === "error" &&
                notice.message.includes("belongs to a different account")
              : notice.type === "success" &&
                notice.message === "Opened the Roblox account browser",
          ),
      ).toBe(true),
    );
    if (failure) {
      expect(savedAccounts[0].lastActive).toBe("");
    } else
      await waitFor(() => expect(savedAccounts[0].lastActive).not.toBe(""));
    expect(privateBrowserNotices()).not.toMatch(/FixtureAccount|123/);
  },
);

it.each([false, true])(
  "bulk main-tab browser action counts only successful native opens (allFail=%s)",
  async (allFail) => {
    browserAccounts();
    openBrowser = async (id) => {
      if (allFail || id === "two")
        throw {
          code: "NETWORK",
          message: "Unable to verify SecondFixture (456)",
        };
      return null;
    };
    mount();
    const account = await screen.findByRole("checkbox", {
      name: "Select FixtureAccount",
    });
    act(() => useSelectionStore.getState().selectAll(["one", "two"]));
    fireEvent.contextMenu(account);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Open Browsers (2)" }),
    );
    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(
          ([command]) => command === "roblox_browser",
        ),
      ).toHaveLength(2),
    );
    await waitFor(() =>
      expect(
        useSnackbarStore
          .getState()
          .notifications.some(
            (notice) =>
              notice.type === "error" &&
              notice.message.includes("Check your connection"),
          ),
      ).toBe(true),
    );
    const success = useSnackbarStore
      .getState()
      .notifications.filter((notice) => notice.type === "success");
    expect(success.map((notice) => notice.message)).toEqual(
      allFail ? [] : ["Opened 1 browser window"],
    );
    expect(savedAccounts[1].lastActive).toBe("");
    expect(privateBrowserNotices()).not.toMatch(
      /FixtureAccount|SecondFixture|123|456/,
    );
  },
);

function privateBrowserNotices() {
  return useSnackbarStore
    .getState()
    .notifications.map((notice) => notice.message)
    .join("\n");
}

it.each([false, true])(
  "opens a custom address without echoing it or exporting a credential (failure=%s)",
  async (failure) => {
    browserAccounts();
    const address =
      "www.roblox.com/users/778899/profile?privateServerLinkCode=fixture-code";
    if (failure) {
      openBrowser = async () => {
        throw {
          code: "INTERNAL",
          message: `Page ${address} for FixtureAccount could not load`,
        };
      };
    }
    mount();
    const account = await screen.findByRole("checkbox", {
      name: "Select FixtureAccount",
    });
    fireEvent.contextMenu(account);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Open Custom" }),
    );
    fireEvent.change(
      await screen.findByRole("textbox", { name: "Roblox URL" }),
      {
        target: { value: address },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: /^Open$/ }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("roblox_browser", {
        accountId: "one",
        url: `https://${address}`,
      }),
    );
    await waitFor(() =>
      expect(privateBrowserNotices()).toBe(
        failure
          ? "Could not open 1 account browser: Reopen the browser and try again."
          : "Opened the Roblox address for 1 account",
      ),
    );
    expect(screen.queryByRole("textbox", { name: "Roblox URL" })).toBeNull();
    expect(privateBrowserNotices()).not.toMatch(
      /778899|fixture-code|FixtureAccount/,
    );
    expect(
      mocks.invoke.mock.calls.some(([command]) =>
        [
          "account_secret",
          "account_reveal",
          "accounts_export_cookies",
        ].includes(command),
      ),
    ).toBe(false);
  },
);

it.each([false, true])(
  "refreshes a selected sign-in without showing its nickname or ID (privacyMode=%s)",
  async (privacyMode) => {
    browserAccounts();
    settingsOverrides.privacyMode = privacyMode;
    savedAccounts[0].username = "FixtureSecretAliasZ";
    savedAccounts[0].userId = "66237891";
    vi.spyOn(api, "validateCookie").mockResolvedValue({
      id: 66237891,
      name: "FixtureSecretAliasZ",
      displayName: "New fixture nickname",
    });
    mount();
    const account = (
      await screen.findAllByRole("checkbox", {
        name: privacyMode ? "Select account" : "Select FixtureSecretAliasZ",
      })
    )[0];
    fireEvent.contextMenu(account);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Re-authenticate" }),
    );
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("roblox_login", {}),
    );
    await waitFor(() =>
      expect(privateBrowserNotices()).toContain("Saved sign-in refreshed"),
    );
    expect(privateBrowserNotices()).toContain(
      privacyMode
        ? "Please sign in to the selected account."
        : "Please sign in to F•••Z.",
    );
    expect(privateBrowserNotices()).not.toMatch(
      /FixtureSecretAliasZ|New fixture nickname|FixtureAccount|66237891/,
    );
    expect(savedAccounts[0].displayName).toBe("New fixture nickname");
  },
);

it.each([false, true])(
  "keeps browser imports private, even when a native save fails (failure=%s)",
  async (failure) => {
    browserAccounts();
    const verified = {
      id: 39570733,
      name: "BrowserFixtureUser",
      displayName: "Browser fixture nickname",
      created: "2020-01-01",
    };
    if (failure) {
      accountSaveError = (accounts) =>
        accounts.some(
          (account) =>
            account.userId === String(verified.id) &&
            account.cookie === "sentra-session:fixture-login",
        )
          ? {
              code: "INTERNAL",
              message: `Could not save ${verified.name}, ${verified.displayName}, ${verified.id}`,
            }
          : undefined;
    }
    vi.spyOn(api, "validateCookie").mockResolvedValue(verified);
    vi.spyOn(api, "getAvatarUrl").mockResolvedValue(
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",
    );
    vi.spyOn(api, "getExtendedUserDetails").mockRejectedValue(
      new Error("Optional details unavailable"),
    );
    vi.spyOn(api, "getAccountStatus").mockRejectedValue(
      new Error("Optional presence unavailable"),
    );
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Add Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Login / Code" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Roblox Login" }));
    await waitFor(() =>
      expect(privateBrowserNotices()).toContain(
        failure
          ? "The sign-in could not be saved."
          : "Account added successfully",
      ),
    );
    if (failure) {
      expect(
        await within(screen.getByRole("dialog")).findByRole("alert"),
      ).toHaveProperty(
        "textContent",
        "Sign-in could not be completed. Try again.",
      );
    }
    for (const secret of [
      verified.name,
      verified.displayName,
      String(verified.id),
    ])
      expect(privateBrowserNotices()).not.toContain(secret);
    expect(
      savedAccounts.some((account) => account.userId === String(verified.id)),
    ).toBe(!failure);
  },
);

it("does not announce a browser opening or change last activity before native preparation completes", async () => {
  browserAccounts();
  let complete!: (result: null) => void;
  openBrowser = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  mount();
  const account = await screen.findByRole("checkbox", {
    name: "Select FixtureAccount",
  });
  fireEvent.contextMenu(account);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Open Home" }));
  await waitFor(() => expect(complete).toBeTypeOf("function"));
  expect(savedAccounts[0].lastActive).toBe("");
  expect(useSnackbarStore.getState().notifications).toEqual([]);
  await act(async () => {
    complete(null);
  });
  await waitFor(() => expect(savedAccounts[0].lastActive).not.toBe(""));
});

afterEach(async () => {
  cleanup();
  queries?.clear();
  vi.unstubAllGlobals();
  await waitFor(() =>
    expect(
      [...listeners.values()].every((handlers) => handlers.size === 0),
    ).toBe(true),
  );
  expect(unexpectedRequests).toEqual([]);
  expect(reportedErrors).toEqual([]);
});

function mount(fullscreenEnabled = false) {
  queries = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
  const workspace = (
    <NativeRoot>
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 900, itemHeight: 60 }}
      >
        <App />
      </VirtuosoMockContext.Provider>
      <VaultSecretDialog />
    </NativeRoot>
  );
  return render(
    <React.StrictMode>
      <Provider store={createNativeStore()}>
        <QueryClientProvider client={queries}>
          <ErrorBoundary>
            <ThemeProvider>
              {fullscreenEnabled ? (
                <FullscreenProvider>{workspace}</FullscreenProvider>
              ) : (
                workspace
              )}
            </ThemeProvider>
          </ErrorBoundary>
        </QueryClientProvider>
      </Provider>
    </React.StrictMode>,
  );
}

async function openAppearance() {
  await screen.findByRole("button", { name: "Add First Account" });
  fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
  fireEvent.click(await screen.findByRole("tab", { name: "Appearance" }));
  return screen.findByRole("tabpanel", { name: "Appearance" });
}

async function displayEntry() {
  await openAppearance();
  return screen.findByRole("button", { name: "Enter fullscreen" });
}

it.each(["sidebar", "topbar"] as const)(
  "leaves fullscreen controls unavailable in the normal %s workspace",
  async (navLayout) => {
    useUIStore.setState({ navLayout });
    settingsOverrides = { navLayout };
    nativeFullscreen = true;
    mount();
    const appearance = await openAppearance();
    expect(await within(appearance).findByText("Surface Tint")).toBeTruthy();
    expect(
      within(appearance).queryByText("Display", { exact: true }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: /fullscreen|return to windowed mode/i,
      }),
    ).toBeNull();
    fireEvent(window, new Event("resize"));
    expect(mocks.isFullscreen).not.toHaveBeenCalled();
    expect(mocks.setFullscreen).not.toHaveBeenCalled();
  },
);

it.each(["sidebar", "topbar"] as const)(
  "keeps the %s workspace and keyboard focus through fullscreen transitions",
  async (navLayout) => {
    const user = userEvent.setup();
    useUIStore.setState({ navLayout });
    settingsOverrides = { navLayout, sidebarHiddenTabs: ["Logs"] };
    mount(true);
    const entry = await displayEntry();
    const appearance = screen.getByRole("tabpanel", { name: "Appearance" });
    const main = screen.getByRole("main");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const appSettings = within(nav).getByRole("button", {
      name: "App Settings",
      current: "page",
    });
    expect(mocks.setFullscreen).not.toHaveBeenCalled();
    expect(mocks.isFullscreen).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Exit fullscreen" }),
    ).toBeNull();
    const requestStart = mocks.invoke.mock.calls.length;

    entry.focus();
    await user.keyboard("{Enter}");
    const exit = await screen.findByRole("button", { name: "Exit fullscreen" });
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBe(
      nav,
    );
    expect(screen.getByRole("main")).toBe(main);
    expect(main.hasAttribute("inert")).toBe(false);
    expect(screen.getByRole("tabpanel", { name: "Appearance" })).toBe(
      appearance,
    );
    expect(
      screen.getByRole("button", { name: "Return to windowed mode" }),
    ).toBe(entry);
    expect(document.activeElement).toBe(entry);
    expect(within(nav).queryByRole("button", { name: "Logs" })).toBeNull();

    exit.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(entry));
    expect(screen.getByRole("button", { name: "Enter fullscreen" })).toBe(
      entry,
    );
    expect(screen.getByRole("tabpanel", { name: "Appearance" })).toBe(
      appearance,
    );
    expect(mocks.setFullscreen.mock.calls).toEqual([[true], [false]]);

    await user.click(entry);
    await screen.findByRole("button", { name: "Exit fullscreen" });
    const accounts = within(nav).getByRole("button", { name: "Accounts" });
    accounts.focus();
    await user.keyboard(" ");
    const add = await screen.findByRole("button", {
      name: "Add First Account",
    });
    expect(accounts.getAttribute("aria-current")).toBe("page");
    expect(appSettings.hasAttribute("aria-current")).toBe(false);
    add.focus();
    nativeFullscreen = false;
    fireEvent(window, new Event("resize"));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Exit fullscreen" }),
      ).toBeNull(),
    );
    expect(document.activeElement).toBe(add);
    expect(screen.getByRole("main")).toBe(main);
    expect(mocks.setFullscreen.mock.calls).toEqual([[true], [false], [true]]);
    expect(
      mocks.invoke.mock.calls
        .slice(requestStart)
        .filter(([command]) =>
          ["config_write", "macro_command", "roblox_launch"].includes(command),
        ),
    ).toEqual([]);
  },
);

it.each([
  ["locked", "Enter PIN"],
  ["recovery", "Your configuration needs attention"],
] as const)(
  "automatically exits fullscreen when storage becomes %s without bypassing the gate",
  async (state, heading) => {
    mount(true);
    fireEvent.click(await displayEntry());
    await screen.findByRole("button", { name: "Exit fullscreen" });
    const requestStart = mocks.invoke.mock.calls.length;
    storage = bootstrapFixture(state).storage;
    act(() => {
      for (const handler of listeners.get("sentra://event") ?? []) {
        handler({ payload: { name: "storage-changed", payload: storage } });
      }
    });
    await screen.findByRole("heading", { name: heading });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Exit fullscreen" }),
      ).toBeNull(),
    );
    expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    expect(document.getElementById("app-container")).toBeNull();
    expect(mocks.setFullscreen.mock.calls).toEqual([[true], [false]]);
    expect(
      mocks.invoke.mock.calls
        .slice(requestStart)
        .filter(([command]) =>
          ["vault_unlock", "config_recover"].includes(command),
        ),
    ).toEqual([]);
  },
);

it("allows a manual fullscreen exit retry when the workspace is loading", async () => {
  mount(true);
  fireEvent.click(await displayEntry());
  await screen.findByRole("button", { name: "Exit fullscreen" });
  mocks.setFullscreen.mockRejectedValueOnce(new Error("Window is busy"));
  act(() => useOnboardingStore.setState({ isInitialized: false }));
  expect(screen.getByText("Loading...")).toBeTruthy();
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Could not exit fullscreen",
  );
  expect(mocks.setFullscreen.mock.calls).toEqual([[true], [false]]);

  fireEvent.click(screen.getByRole("button", { name: "Exit fullscreen" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Exit fullscreen" }),
    ).toBeNull(),
  );
  expect(screen.getByText("Loading...")).toBeTruthy();
  expect(document.getElementById("app-container")).toBeNull();
  expect(mocks.setFullscreen.mock.calls).toEqual([[true], [false], [false]]);
});

it.each([false, true])(
  "opens the returning-user renderer without a second PIN gate (protected=%s)",
  async (protectedVault) => {
    storage = { ...storage, protected: protectedVault };
    mount();
    await screen.findByRole("button", { name: "Add First Account" });
    await act(async () => {});
    expect(screen.queryByText("Enter PIN")).toBeNull();
    expect(document.querySelector("input[type='password']")).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalledWith("vault_status", {});
    expect(useOnboardingStore.getState().hasCompletedOnboarding).toBe(true);
  },
);

it("shows native first-run onboarding without authenticating or launching a client", async () => {
  storage = { ...storage, protected: false };
  hasConfig = false;
  mount();
  await screen.findByRole("button", { name: "Get Started" });
  expect(useOnboardingStore.getState().isFirstLaunch).toBe(true);
  expect(screen.queryByText("Enter PIN")).toBeNull();
  expect(mocks.invoke).toHaveBeenCalledWith("system_info", {
    kind: "hasConfig",
  });
});

it("replaces the complete renderer on lock and restores it after native master-password unlock", async () => {
  mount();
  await screen.findByRole("button", { name: "Add First Account" });
  storage = bootstrapFixture("locked").storage;
  act(() => {
    for (const handler of listeners.get("sentra://event") ?? []) {
      handler({ payload: { name: "storage-changed", payload: storage } });
    }
  });
  await screen.findByRole("heading", { name: "Enter PIN" });
  expect(document.getElementById("app-container")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Use master password instead" }),
  );
  fireEvent.change(screen.getByLabelText("Master password"), {
    target: { value: "fixture-master-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
  await screen.findByRole("button", { name: "Add First Account" });
  await act(async () => {});
  expect(screen.queryByText("Enter PIN")).toBeNull();
  expect(document.querySelector("input[type='password']")).toBeNull();
  expect(mocks.invoke).toHaveBeenCalledWith("vault_unlock", {
    password: "fixture-master-password",
  });
});
