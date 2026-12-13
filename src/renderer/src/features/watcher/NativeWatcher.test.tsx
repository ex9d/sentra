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
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeEvent } from "@renderer/api/native";
import {
  accountFixture,
  sessionFixture,
  settingsFixture,
} from "@renderer/tests/fixtures";
import NativeWatcher from "./NativeWatcher";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  handler: undefined as ((event: NativeEvent) => void) | undefined,
}));
vi.mock("@renderer/api/native", async (original) => ({
  ...(await original<typeof import("@renderer/api/native")>()),
  invokeNative: mocks.invoke,
  onNativeEvent: (handler: (event: NativeEvent) => void) => {
    mocks.handler = handler;
    return () => {
      mocks.handler = undefined;
    };
  },
}));
vi.mock("@renderer/hooks/queries", () => ({
  useAccountsManager: () => ({ accounts }),
}));
let sessions = [sessionFixture()];
let accounts = [accountFixture()];
let primaryAccountId: string | null = null;
let config = {
  enabled: true,
  autoRestart: false,
  maxRestartAttempts: 3,
  restartDelaySeconds: 10,
  checkIntervalMs: 5000,
  logCheckIntervalMs: 2000,
};
const activity = {
  timestamp: 1000,
  type: "session-started",
  sessionId: "session-one",
  username: "FixtureAccount",
  message: "Started for FixtureAccount",
};
let events = [activity];
beforeEach(() => {
  localStorage.clear();
  sessions = [sessionFixture()];
  accounts = [accountFixture()];
  events = [activity];
  primaryAccountId = null;
  config = {
    enabled: true,
    autoRestart: false,
    maxRestartAttempts: 3,
    restartDelaySeconds: 37,
    checkIntervalMs: 5000,
    logCheckIntervalMs: 2000,
  };
  vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  mocks.invoke
    .mockReset()
    .mockImplementation(
      async (command: string, args: Record<string, unknown>) => {
        if (command === "sessions_get") return sessions;
        if (command === "accounts_get") return accounts;
        if (command === "config_read")
          return args.key === "settings"
            ? settingsFixture({ primaryAccountId })
            : args.key === "launchPresets" || args.key === "serverHistory"
              ? []
              : config;
        if (command === "config_write") {
          config = { ...config, ...(args.value as object) };
          return;
        }
        if (command === "system_info") return events;
        if (command === "roblox_launch") return sessionFixture();
        return undefined;
      },
    );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function mount(
  privacyMode = false,
  onBatchLaunchRequest?: (callback: (path?: string) => void) => void,
) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NativeWatcher
        privacyMode={privacyMode}
        onBatchLaunchRequest={onBatchLaunchRequest}
      />
    </QueryClientProvider>,
  );
}
it("uses tracked session IDs for focus, minimize, and per-client anti-AFK", async () => {
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Client actions" }),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Minimize client" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("window_command", {
      action: "minimize",
      sessionId: "session-one",
    }),
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Client actions",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Client actions" }));
  fireEvent.click(
    screen.getByRole("menuitem", { name: "Pause anti-AFK for client" }),
  );
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("session_action", {
      id: "session-one",
      action: "antiAfkDisable",
    }),
  );
});
it("shows current CPU and RAM and forwards minimize-all without stopping clients", async () => {
  sessions[0].process.cpuPercent = 12.5;
  sessions[0].process.memoryBytes = 256 * 1024 * 1024;
  mount();
  expect(await screen.findByText(/CPU 12.5% · 256 MB/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Minimize all" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("window_command", {
      action: "minimizeAll",
      sessionId: undefined,
    }),
  );
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "session_action"),
  ).toBe(false);
});
it("can dismiss the existing client menu with Escape", async () => {
  mount();
  const trigger = await screen.findByRole("button", { name: "Client actions" });
  trigger.focus();
  fireEvent.click(trigger);
  const menu = screen.getByRole("menu");
  fireEvent.keyDown(menu, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});
it("keeps permission failures visible in the original account monitor", async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "window_command")
      throw new Error("Allow Sentra in Accessibility settings");
    return original(command, args);
  });
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Client actions" }),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Focus client" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Allow Sentra in Accessibility settings",
  );
});
it("restores the account monitor, configuration, and live native event log", async () => {
  mount();
  expect(screen.getByRole("heading", { name: "Account Watcher" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Launch Config" })).toBeTruthy();
  await screen.findByText("Started");
  act(() =>
    mocks.handler?.({
      name: "watcher-event",
      payload: {
        ...activity,
        timestamp: 2000,
        message: "Native status changed",
      },
    }),
  );
  await screen.findByText("Native status changed");
});
it("untracks without terminating when the original keep-running control is clicked", async () => {
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Stop watching (keep running)" }),
  );
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("session_action", {
      id: "session-one",
      action: "untrack",
    }),
  );
});
it("requires explicit confirmation before stopping tracked clients", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Stop All" }));
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "session_action"),
  ).toBe(false);
  vi.mocked(window.confirm).mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Stop All" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("session_action", {
      id: "session-one",
      action: "stop",
    }),
  );
  expect(window.confirm).toHaveBeenCalledWith(
    expect.stringContaining("Untracked clients will not be touched"),
  );
});
it("surfaces tracked-process identity failures without a broad kill command", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(
    async (command: string, args: Record<string, unknown>) => {
      if (command === "session_action")
        throw new Error("Process identity changed");
      return invoke(command, args);
    },
  );
  vi.mocked(window.confirm).mockReturnValue(true);
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Stop All" }));
  await waitFor(() =>
    expect(window.alert).toHaveBeenCalledWith("Process identity changed"),
  );
});
it("does not launch an account until a valid target and selection are provided", async () => {
  sessions = [];
  config.enabled = false;
  mount();
  await screen.findByText("Started");
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Select FixtureAccount" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Launch (1)" }));
  expect(window.alert).toHaveBeenCalledWith("Please enter a Place ID first");
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "roblox_launch"),
  ).toBe(false);
});
it("redacts account identities, crash details, and event messages in privacy mode", async () => {
  sessions = [
    {
      ...sessionFixture(),
      status: "crashed",
      lastError: "FixtureAccount disconnected",
    },
  ];
  mount(true);
  await screen.findByText("Session activity hidden in privacy mode.");
  expect(screen.queryByText(/FixtureAccount/)).toBeNull();
  expect(screen.queryByRole("checkbox", { name: /FixtureAccount/ })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Select account" })).toBeTruthy();
});

it("launches additional selected accounts while monitoring and preserves auto-rejoin preferences", async () => {
  accounts.push(
    accountFixture({
      id: "two",
      username: "SecondAccount",
      displayName: "Second account",
      cookie: "sentra-account:two",
    }),
  );
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "roblox_launch") {
      const session = {
        ...sessionFixture(),
        id: "session-two",
        accountId: "two",
      };
      sessions.push(session);
      return session;
    }
    return original(command, args);
  });
  mount();
  await screen.findByRole("button", { name: "Pause monitoring" });
  fireEvent.change(screen.getByRole("textbox", { name: /Place ID/ }), {
    target: { value: "456" },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Select SecondAccount" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Launch (1)" }));
  expect(await screen.findByRole("status")).toHaveProperty(
    "textContent",
    "1 launched.",
  );
  expect(mocks.invoke).toHaveBeenCalledWith("roblox_launch", {
    request: {
      accountId: "two",
      target: { kind: "place", placeId: 456 },
      installPath: undefined,
    },
  });
  expect(config.autoRestart).toBe(false);
  expect(config.restartDelaySeconds).toBe(37);
  expect(
    mocks.invoke.mock.calls
      .filter(([command]) => command === "config_write")
      .map(([, args]) => args),
  ).toEqual([{ key: "watcherConfig", value: { enabled: true } }]);
});

it("enables auto-rejoin only after an explicit toggle without replacing the saved delay", async () => {
  mount();
  const checkbox = await screen.findByRole("checkbox", {
    name: "Enable auto-rejoin",
  });
  await waitFor(() =>
    expect(checkbox.getAttribute("aria-disabled")).toBe("false"),
  );
  expect(checkbox.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(checkbox);
  await waitFor(() =>
    expect(checkbox.getAttribute("aria-checked")).toBe("true"),
  );
  expect(mocks.invoke).toHaveBeenCalledWith("config_write", {
    key: "watcherConfig",
    value: { autoRestart: true },
  });
  expect(config.restartDelaySeconds).toBe(37);
});

it("loads scheduled-restart events without failing the watcher", async () => {
  events = [
    {
      timestamp: 2000,
      type: "session-restarting",
      sessionId: "session-one",
      username: "FixtureAccount",
      message: "Scheduled client relaunch",
    },
  ];
  mount();
  expect(await screen.findByText("Scheduled client relaunch")).toBeTruthy();
  expect(screen.queryByText(/Could not load the watcher/)).toBeNull();
});

it("searches and filters accounts and selects only the visible rows", async () => {
  accounts.push(
    accountFixture({
      id: "two",
      username: "SecondAccount",
      displayName: "Second account",
    }),
  );
  mount();
  await screen.findByRole("button", { name: "Client actions" });
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search watcher accounts" }),
    { target: { value: "second" } },
  );
  expect(
    screen.queryByRole("checkbox", { name: "Select FixtureAccount" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Select visible" }));
  expect(
    screen
      .getByRole("checkbox", { name: "Select SecondAccount" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search watcher accounts" }),
    { target: { value: "" } },
  );
  expect(
    screen
      .getByRole("checkbox", { name: "Select FixtureAccount" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  fireEvent.change(
    screen.getByRole("combobox", { name: "Filter watcher accounts" }),
    { target: { value: "inactive" } },
  );
  expect(
    screen.queryByRole("checkbox", { name: "Select FixtureAccount" }),
  ).toBeNull();
  expect(
    screen.getByRole("checkbox", { name: "Select SecondAccount" }),
  ).toBeTruthy();
});

it("caps visible selection at 30 and drops selections for deleted accounts", async () => {
  sessions = [];
  accounts = Array.from({ length: 32 }, (_, index) =>
    accountFixture({ id: String(index), username: `Account${index}` }),
  );
  const view = mount();
  await screen.findByText("Started");
  fireEvent.click(screen.getByRole("button", { name: "Select visible" }));
  expect(screen.getByText("30/30 selected")).toBeTruthy();
  expect(
    screen
      .getByRole("checkbox", { name: "Select Account30" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  accounts = accounts.slice(2);
  view.rerender(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NativeWatcher />
    </QueryClientProvider>,
  );
  await screen.findByText("28/30 selected");
});

it("cancels remaining batch launches after the in-flight client finishes", async () => {
  sessions = [];
  accounts.push(
    accountFixture({
      id: "two",
      username: "SecondAccount",
      cookie: "sentra-account:two",
    }),
  );
  let finishLaunch!: (value: ReturnType<typeof sessionFixture>) => void;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "roblox_launch") {
      const session = await new Promise<ReturnType<typeof sessionFixture>>(
        (resolve) => {
          finishLaunch = resolve;
        },
      );
      sessions.push(session);
      return session;
    }
    return original(command, args);
  });
  mount();
  await screen.findByText("Started");
  fireEvent.change(screen.getByRole("textbox", { name: /Place ID/ }), {
    target: { value: "456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Select visible" }));
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  await screen.findByText("Launching 1 of 2…");
  expect(
    screen.getByText(
      "Cancel queue skips remaining accounts after the current launch finishes.",
    ),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel queue" }));
  expect(screen.getByRole("status").textContent).toBe(
    "Cancellation requested. Waiting for the current launch to finish.",
  );
  await act(async () => finishLaunch(sessionFixture()));
  await screen.findByText("Cancelled remaining launches. 1 launched.");
  fireEvent.click(
    screen.getByRole("button", { name: "Select accounts to retry (1)" }),
  );
  expect(
    screen
      .getByRole("checkbox", { name: "Select FixtureAccount" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  expect(
    screen
      .getByRole("checkbox", { name: "Select SecondAccount" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_launch"),
  ).toHaveLength(1);
});

it("keeps failed monitoring changes visible and leaves the watcher running", async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "config_write")
      throw new Error("Config changed outside Sentra");
    return original(command, args);
  });
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Pause monitoring" }),
  );
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Config changed outside Sentra",
  );
  expect(screen.getByRole("button", { name: "Pause monitoring" })).toBeTruthy();
});

it("rejects unsafe and non-decimal Place IDs before making a launch request", async () => {
  sessions = [];
  mount();
  await screen.findByText("Started");
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Select FixtureAccount" }),
  );
  for (const value of ["1e3", "9007199254740993", "0x1A"]) {
    fireEvent.change(screen.getByRole("textbox", { name: /Place ID/ }), {
      target: { value },
    });
    fireEvent.click(screen.getByRole("button", { name: "Launch (1)" }));
  }
  expect(window.alert).toHaveBeenCalledTimes(3);
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "roblox_launch"),
  ).toBe(false);
});

it("resets session uptime immediately after a restart and clamps future timestamps", async () => {
  vi.spyOn(Date, "now").mockReturnValue(100_000);
  mount();
  await screen.findByText("1:39");
  act(() =>
    mocks.handler?.({
      name: "sessions-changed",
      payload: [{ ...sessionFixture(), startedAt: 200_000 }],
    }),
  );
  await screen.findByText("0:00");
  expect(screen.queryByText(/^-\d/)).toBeNull();
});

it("merges saved history with live events that arrive while initialization is pending", async () => {
  let finishHistory!: (value: (typeof activity)[]) => void;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "system_info") {
      return new Promise<(typeof activity)[]>((resolve) => {
        finishHistory = resolve;
      });
    }
    return original(command, args);
  });
  mount();
  act(() =>
    mocks.handler?.({
      name: "watcher-event",
      payload: {
        ...activity,
        timestamp: 2000,
        message: "Live event during load",
      },
    }),
  );
  await screen.findByText("Live event during load");
  await act(async () => finishHistory([activity]));
  expect(screen.getByText("Started")).toBeTruthy();
  expect(screen.getByText("Live event during load")).toBeTruthy();
});

it("can retry a failed initial load without leaving the watcher tab", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const original = mocks.invoke.getMockImplementation()!;
  let failed = false;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "sessions_get" && !failed) {
      failed = true;
      throw new Error("Temporary read failure");
    }
    return original(command, args);
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await screen.findByRole("button", { name: "Client actions" });
  expect(screen.queryByText("Could not load the watcher.")).toBeNull();
});

it("skips queued accounts that become tracked before their launch begins", async () => {
  sessions = [];
  accounts.push(
    accountFixture({
      id: "two",
      username: "SecondAccount",
      cookie: "sentra-account:two",
    }),
  );
  let finishLaunch!: (value: ReturnType<typeof sessionFixture>) => void;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "roblox_launch") {
      const session = await new Promise<ReturnType<typeof sessionFixture>>(
        (resolve) => {
          finishLaunch = resolve;
        },
      );
      sessions.push(session);
      return session;
    }
    return original(command, args);
  });
  mount();
  await screen.findByText("Started");
  fireEvent.change(screen.getByRole("textbox", { name: /Place ID/ }), {
    target: { value: "456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Select visible" }));
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  await screen.findByText("Launching 1 of 2…");
  const second = { ...sessionFixture(), id: "session-two", accountId: "two" };
  sessions.push(second);
  act(() => mocks.handler?.({ name: "sessions-changed", payload: [second] }));
  await act(async () => finishLaunch(sessionFixture()));
  await screen.findByText("1 launched · 1 skipped.");
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_launch"),
  ).toHaveLength(1);
});

it("does not run installation-picker callbacks after the watcher unmounts", async () => {
  sessions = [];
  let callback: ((path?: string) => void) | undefined;
  const view = mount(false, (launch) => {
    callback = launch;
  });
  await screen.findByText("Started");
  fireEvent.change(screen.getByRole("textbox", { name: /Place ID/ }), {
    target: { value: "456" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Start watching this account" }),
  );
  expect(callback).toBeTypeOf("function");
  view.unmount();
  callback?.("/isolated/RobloxPlayer");
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "roblox_launch"),
  ).toBe(false);
});

it("runs a single-account installation callback once and does not show a queue cancel button", async () => {
  sessions = [];
  let callback: ((path?: string) => void) | undefined;
  let finishLaunch!: (value: ReturnType<typeof sessionFixture>) => void;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "roblox_launch") {
      const session = await new Promise<ReturnType<typeof sessionFixture>>(
        (resolve) => {
          finishLaunch = resolve;
        },
      );
      sessions.push(session);
      return session;
    }
    return original(command, args);
  });
  mount(false, (launch) => {
    callback = launch;
  });
  await screen.findByText("Started");
  fireEvent.change(screen.getByRole("textbox", { name: /Place ID/ }), {
    target: { value: "456" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Start watching this account" }),
  );
  act(() => {
    callback?.();
    callback?.();
  });
  await waitFor(() =>
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === "roblox_launch",
      ),
    ).toHaveLength(1),
  );
  expect(screen.queryByRole("button", { name: "Cancel queue" })).toBeNull();
  await act(async () => finishLaunch(sessionFixture()));
  act(() => callback?.());
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_launch"),
  ).toHaveLength(1);
});

it("redacts client errors in tooltips and alerts while privacy mode is active", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "window_command" || command === "session_action")
      throw new Error("FixtureAccount failed");
    return original(command, args);
  });
  mount(true);
  fireEvent.click(
    await screen.findByRole("button", { name: "Client actions" }),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Focus client" }));
  await screen.findByText(
    "Client action failed. Turn off privacy mode to view details.",
  );
  expect(
    screen
      .getByRole("button", { name: "Client actions" })
      .getAttribute("title"),
  ).toBe("Client action failed");
  fireEvent.click(
    screen.getByRole("button", { name: "Stop watching (keep running)" }),
  );
  await waitFor(() =>
    expect(window.alert).toHaveBeenCalledWith(
      "Could not untrack the hidden account's client.",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Minimize all" }));
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
  expect(document.body.textContent).not.toContain("FixtureAccount failed");
});

it("opens history, performance profiles and diagnostics without losing the monitor", async () => {
  mount();
  await screen.findByText("FixtureAccount");
  fireEvent.click(screen.getByRole("button", { name: "Server history" }));
  expect(
    await screen.findByRole("region", { name: "Server history" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Performance" }));
  expect(
    await screen.findByRole("heading", {
      name: "Portable performance profiles",
    }),
  ).toBeTruthy();
  config = { ...config, autoRestart: true, restartDelaySeconds: 11 };
  act(() =>
    mocks.handler?.({
      name: "config-changed",
      payload: { key: "robloxSettings" },
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
  expect(
    await screen.findByRole("heading", { name: "Review before sharing" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Monitor" }));
  expect(await screen.findByText(/11s delay/)).toBeTruthy();
  expect(screen.getByText("FixtureAccount")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Client actions" })).toBeTruthy();
});

const firstJob = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const secondJob = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const openServer = (id: string, playing = 1) => ({
  id,
  playing,
  maxPlayers: 10,
  ping: 20,
  fps: 60,
});
function publicServers(
  data: ReturnType<typeof openServer>[],
  nextPageCursor: string | null = null,
) {
  return {
    status: 200,
    body: JSON.stringify({ data, nextPageCursor, previousPageCursor: null }),
    headers: {},
  };
}
function usePublicServerResponses(respond: (url: URL) => unknown) {
  const previous = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(
    (command: string, args: Record<string, unknown>) => {
      if (command === "roblox_http")
        return respond(new URL((args.request as { url: string }).url));
      return previous(command, args);
    },
  );
}
async function selectTestQueue() {
  sessions = [];
  accounts = [
    accountFixture(),
    accountFixture({
      id: "two",
      userId: "456",
      username: "OtherAccount",
      displayName: "OtherAccount",
      cookie: "sentra-account:two",
    }),
  ];
  mount();
  await screen.findByText("OtherAccount");
  fireEvent.change(screen.getByLabelText(/Place ID/), {
    target: { value: "123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Select visible" }));
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Launch (2)" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
}

it("assigns distinct open public servers across paginated results before starting a batch", async () => {
  const urls: URL[] = [];
  usePublicServerResponses((url) => {
    urls.push(url);
    return url.searchParams.has("cursor")
      ? publicServers([openServer(firstJob), openServer(secondJob)])
      : publicServers(
          [
            openServer(firstJob),
            openServer("invalid"),
            openServer(secondJob, 10),
          ],
          "more",
        );
  });
  await selectTestQueue();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Separate public servers" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  await screen.findByText("2 launched.");
  expect(
    urls.map((url) => [
      url.searchParams.get("sortOrder"),
      url.searchParams.get("excludeFullGames"),
      url.searchParams.get("cursor"),
    ]),
  ).toEqual([
    ["Asc", "true", null],
    ["Asc", "true", "more"],
  ]);
  const launches = mocks.invoke.mock.calls.filter(
    ([command]) => command === "roblox_launch",
  );
  expect(launches.map(([, args]) => args.request)).toEqual([
    {
      accountId: "one",
      target: { kind: "server", placeId: 123, jobId: firstJob },
      installPath: undefined,
    },
    {
      accountId: "two",
      target: { kind: "server", placeId: 123, jobId: secondJob },
      installPath: undefined,
    },
  ]);
});

it("protects the primary account even if selected before the option is enabled", async () => {
  primaryAccountId = "one";
  await selectTestQueue();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Skip primary account" }),
  );
  expect(
    screen.getByText(
      "The selected primary account is excluded from this batch.",
    ),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Launch (1)" }));
  await screen.findByText("1 launched.");
  const launches = mocks.invoke.mock.calls.filter(
    ([command]) => command === "roblox_launch",
  );
  expect(launches.map(([, args]) => args.request.accountId)).toEqual(["two"]);
});

it("keeps the separate-server promise when the list lacks enough distinct jobs", async () => {
  usePublicServerResponses(() =>
    publicServers([openServer(firstJob)], "repeated"),
  );
  await selectTestQueue();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Separate public servers" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Found 1 open public servers for 2 accounts",
  );
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_http"),
  ).toHaveLength(2);
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "roblox_launch"),
  ).toBe(false);
});

it("cancels during the server lookup before any client starts", async () => {
  let resolve!: (response: ReturnType<typeof publicServers>) => void;
  usePublicServerResponses(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await selectTestQueue();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Separate public servers" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  await waitFor(() => expect(resolve).toBeTypeOf("function"));
  fireEvent.click(screen.getByRole("button", { name: "Cancel queue" }));
  expect(
    screen.getByText(/Waiting for the server lookup to finish/),
  ).toBeTruthy();
  await act(async () =>
    resolve(publicServers([openServer(firstJob), openServer(secondJob)])),
  );
  await screen.findByText("Cancelled before launching any accounts.");
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "roblox_launch"),
  ).toBe(false);
});

it("uses the same public job for the whole batch only after finding enough free slots", async () => {
  const urls: URL[] = [];
  usePublicServerResponses((url) => {
    urls.push(url);
    return url.searchParams.has("cursor")
      ? publicServers([openServer(secondJob, 8)])
      : publicServers([openServer(firstJob, 9)], "more");
  });
  await selectTestQueue();
  const separate = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Separate public servers",
  });
  fireEvent.click(separate);
  fireEvent.click(screen.getByRole("checkbox", { name: "Same public server" }));
  expect(separate.checked).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  await screen.findByText("2 launched.");
  expect(urls.map((url) => url.searchParams.get("cursor"))).toEqual([
    null,
    "more",
  ]);
  const launches = mocks.invoke.mock.calls.filter(
    ([command]) => command === "roblox_launch",
  );
  expect(launches.map(([, args]) => args.request.target)).toEqual([
    { kind: "server", placeId: 123, jobId: secondJob },
    { kind: "server", placeId: 123, jobId: secondJob },
  ]);
});

it("leaves every account unstarted when no public job can fit the batch", async () => {
  usePublicServerResponses(() =>
    publicServers([openServer(firstJob, 9), openServer(secondJob, 9)]),
  );
  await selectTestQueue();
  fireEvent.click(screen.getByRole("checkbox", { name: "Same public server" }));
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "No public server had room for 2 accounts",
  );
  expect(
    await screen.findByRole("button", { name: "Select accounts to retry (2)" }),
  ).toBeTruthy();
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "roblox_launch"),
  ).toBe(false);
});

it("shows per-account results and reselects only the account whose launch failed", async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "roblox_launch" && args.request.accountId === "two") {
      throw new Error("Server closed");
    }
    return original(command, args);
  });
  await selectTestQueue();
  fireEvent.click(screen.getByRole("button", { name: "Launch (2)" }));
  await screen.findByText("1 launched · 1 failed.");
  const results = within(
    screen.getByRole("region", { name: "Last batch results" }),
  );
  fireEvent.click(results.getByText("Batch results (2)"));
  expect(
    results.getAllByRole("listitem").map((item) => item.textContent),
  ).toEqual([
    "FixtureAccount · Launched",
    "OtherAccount · Failed · Error launching: Server closed",
  ]);
  fireEvent.click(
    results.getByRole("button", { name: "Select accounts to retry (1)" }),
  );
  expect(
    screen
      .getByRole("checkbox", { name: "Select FixtureAccount" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  expect(
    screen
      .getByRole("checkbox", { name: "Select OtherAccount" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_launch"),
  ).toHaveLength(2);
});

it("ignores a superseded installation selection callback even when the newer launch has finished", async () => {
  sessions = [];
  const callbacks: ((path?: string) => void)[] = [];
  mount(false, (callback) => callbacks.push(callback));
  await screen.findByText("Started");
  const place = screen.getByRole("textbox", { name: /Place ID/ });
  fireEvent.change(place, { target: { value: "456" } });
  fireEvent.click(
    screen.getByRole("button", { name: "Start watching this account" }),
  );
  fireEvent.change(place, { target: { value: "789" } });
  await act(async () => callbacks[0]());
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "roblox_launch"),
  ).toBe(false);
  fireEvent.click(
    screen.getByRole("button", { name: "Start watching this account" }),
  );
  expect(callbacks).toHaveLength(2);
  await act(async () => callbacks[1]());
  await act(async () => callbacks[0]());
  const launches = mocks.invoke.mock.calls.filter(
    ([command]) => command === "roblox_launch",
  );
  expect(launches.map(([, args]) => args.request.target.placeId)).toEqual([
    789,
  ]);
});
