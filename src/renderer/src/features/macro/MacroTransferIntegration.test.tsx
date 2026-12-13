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
import { AccountStatus, type Account } from "@renderer/types";
import MacroTab from "./MacroTab";
import { serializeBssProfile } from "./api";
import {
  defaultBssProfile,
  type BssProfile,
  type BssAccountSettings,
  type MacroSnapshot,
} from "./types";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), events: vi.fn() }));
vi.mock("@renderer/api/native", () => ({
  invokeNative: mocks.invoke,
  onNativeEvent: mocks.events,
}));

const account = (id: string): Account => ({
  id,
  username: id,
  displayName: id,
  userId: id === "account-one" ? "123" : "456",
  status: AccountStatus.Offline,
  notes: "",
  avatarUrl: "",
  lastActive: "",
  robuxBalance: 0,
  friendCount: 0,
  followerCount: 0,
  followingCount: 0,
});
const accounts = [account("account-one"), account("account-two")];
let profiles: Record<string, BssProfile>;
let accountSettings: Record<string, BssAccountSettings>;
let runtimes: MacroSnapshot["runtimes"];
const snapshot = (): MacroSnapshot => ({
  capabilities: {
    platform: "macos",
    backend: "Quartz",
    input: true,
    recording: true,
    capture: false,
    background: false,
    minimized: false,
    keyboardIsolation: false,
    mouseIsolation: false,
    permissionRequired: [],
    emergencyHotkey: "Ctrl+Shift+F12",
  },
  sessions: [],
  programs: [
    {
      version: 2,
      id: "saved-route",
      name: "Recorded route",
      actions: [{ kind: "wait", durationMs: 100 }],
      speed: 1,
      loops: 1,
    },
  ],
  profiles: structuredClone(profiles),
  accountSettings: structuredClone(accountSettings),
  templates: [],
  runtimes,
  recording: null,
  logs: [],
});

beforeEach(() => {
  accountSettings = {
    "account-one": {
      moveSpeed: 24,
      keyDelayMs: 50,
      sprinklerSlot: null,
      navigation: {
        enabled: false,
        preferredHiveSlot: 1,
        beeCount: 25,
        maxResets: 5,
      },
    },
    "account-two": {
      moveSpeed: 28,
      keyDelayMs: 60,
      sprinklerSlot: 2,
      navigation: {
        enabled: false,
        preferredHiveSlot: 1,
        beeCount: 25,
        maxResets: 5,
      },
    },
  };
  profiles = {
    "account-one": defaultBssProfile(),
    "account-two": { ...defaultBssProfile(), field: "Clover" },
  };
  runtimes = [];
  mocks.events.mockReset().mockReturnValue(() => {});
  mocks.invoke.mockReset().mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot();
    return null;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
function section(name: string) {
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    ).getByRole("button", { name }),
  );
}
function settingsProfiles() {
  section("Settings");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro settings categories" }),
    ).getByRole("button", { name: "Presets" }),
  );
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro settings" }),
    ).getByRole("button", { name: "Import & export" }),
  );
}
function importProfile(profile: BssProfile) {
  const source = serializeBssProfile(profile);
  fireEvent.change(screen.getByLabelText("Import Gather profile file"), {
    target: {
      files: [{ size: source.length, text: async () => source } as File],
    },
  });
}
function renderMacro() {
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queries}>
      <MacroTab
        accounts={accounts}
        accountId="account-one"
        selectedAccountIds={["account-one", "account-two"]}
      />
    </QueryClientProvider>,
  );
}
const startButton = () =>
  screen.getByRole("button", { name: "Start Bee Swarm" }) as HTMLButtonElement;
const saveCalls = () =>
  mocks.invoke.mock.calls.filter(([, args]) => args.action === "saveProfile");

it("keeps game setup busy across navigation and preserves the account's dirty field draft", async () => {
  const saved = deferred<BssAccountSettings>();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) => {
    if (args.action === "pasteField")
      return Promise.resolve({
        ...defaultBssProfile(),
        id: "legacy-paste",
        field: "Rose",
        moveMs: 1000,
        movement: null,
      });
    if (args.action === "saveAccountSettings")
      return saved.promise.then((value) => {
        accountSettings[args.accountId] = value;
        return value;
      });
    if (args.action === "saveProfile") {
      profiles[args.accountId] = args.profile;
      return Promise.resolve(args.profile);
    }
    return original(command, args);
  });
  renderMacro();
  await screen.findByLabelText("Gathering field");
  fireEvent.click(
    screen.getByRole("button", {
      name: "Actions for gather field 1: Sunflower",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Paste field" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Gathering field")).toHaveProperty(
      "value",
      "Rose",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Gather options" }));
  expect(screen.getByLabelText("Distance (studs)")).toHaveProperty(
    "value",
    "24",
  );
  section("Settings");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro settings categories" }),
    ).getByRole("button", { name: "Game" }),
  );
  fireEvent.change(
    screen.getByLabelText("Unbuffed move speed from BSS (studs/s)"),
    { target: { value: "30" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save game settings" }));
  expect(
    screen.getByRole("button", { name: /^Save (profile|changes)$/ }),
  ).toHaveProperty("disabled", true);
  section("Tools");
  expect(screen.getByRole("button", { name: "Record client" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByRole("button", { name: "Import" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.change(screen.getByLabelText("Saved macro"), {
    target: { value: "saved-route" },
  });
  expect(screen.getByRole("button", { name: "Save macro" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByRole("button", { name: "Delete" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(
    mocks.invoke.mock.calls.some(([, args]) => args.action === "delete"),
  ).toBe(false);
  settingsProfiles();
  expect(screen.getByRole("button", { name: "Import profile" })).toHaveProperty(
    "disabled",
    true,
  );
  section("Gather");
  expect(startButton().disabled).toBe(true);
  await act(async () =>
    saved.resolve({
      moveSpeed: 30,
      keyDelayMs: 50,
      sprinklerSlot: null,
      navigation: {
        enabled: false,
        preferredHiveSlot: 1,
        beeCount: 25,
        maxResets: 5,
      },
    }),
  );
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Rose",
  );
  fireEvent.click(screen.getByRole("button", { name: "Gather options" }));
  expect(screen.getByLabelText("Distance (studs)")).toHaveProperty(
    "value",
    "24",
  );
  expect(startButton().disabled).toBe(false);
  fireEvent.click(
    screen.getByRole("button", { name: /^Save (profile|changes)$/ }),
  );
  await waitFor(() => expect(saveCalls()).toHaveLength(1));
  expect(saveCalls()[0][1].profile).toMatchObject({
    field: "Rose",
    movement: { speedStudsPerSecond: 30, keyDelayMs: 50, legStuds: 24 },
  });
});

it.each([false, true])(
  "keeps clean field distance through speed changes with saved profile = %s",
  async (hasSavedProfile) => {
    if (!hasSavedProfile) delete profiles["account-one"];
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) => {
      if (args.action === "saveAccountSettings")
        return Promise.resolve(args.program);
      return original(command, args);
    });
    renderMacro();
    await screen.findByLabelText("Gathering field");
    fireEvent.click(screen.getByRole("button", { name: "Gather options" }));
    expect(screen.getByLabelText("Distance (studs)")).toHaveProperty(
      "value",
      "12",
    );
    for (const speed of [30, 40]) {
      section("Settings");
      fireEvent.click(
        within(
          screen.getByRole("navigation", { name: "Macro settings categories" }),
        ).getByRole("button", { name: "Game" }),
      );
      fireEvent.change(
        screen.getByLabelText("Unbuffed move speed from BSS (studs/s)"),
        { target: { value: String(speed) } },
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Save game settings" }),
      );
      await screen.findByRole("button", { name: "Save game settings" });
      section("Gather");
      fireEvent.click(screen.getByRole("button", { name: "Gather options" }));
      expect(screen.getByLabelText("Distance (studs)")).toHaveProperty(
        "value",
        "12",
      );
    }
    expect(saveCalls()).toHaveLength(0);
  },
);

it("keeps local account calibration when an imported profile carries another speed and sprinkler", async () => {
  const imported = {
    ...defaultBssProfile(),
    field: "Cactus",
    movement: { speedStudsPerSecond: 99, keyDelayMs: 5, legStuds: 9 },
    sprinklerSlot: 7,
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) => {
    if (args.action === "saveProfile") {
      profiles[args.accountId] = args.profile;
      return Promise.resolve(args.profile);
    }
    return original(command, args);
  });
  renderMacro();
  await screen.findByLabelText("Gathering field");
  settingsProfiles();
  importProfile(imported);
  await screen.findByText(
    "Profile imported and saved for the selected account.",
  );
  section("Gather");
  fireEvent.click(screen.getByRole("button", { name: "Gather options" }));
  expect(screen.getByLabelText("Distance (studs)")).toHaveProperty(
    "value",
    "9",
  );
  fireEvent.click(
    screen.getByRole("button", { name: /^Save (profile|changes)$/ }),
  );
  await waitFor(() => expect(saveCalls()).toHaveLength(2));
  expect(saveCalls()[1][1].profile).toMatchObject({
    field: "Cactus",
    movement: { speedStudsPerSecond: 24, keyDelayMs: 50, legStuds: 9 },
    sprinklerSlot: null,
  });
  expect(accountSettings["account-one"].moveSpeed).toBe(24);
});

it("keeps a pending preset load exclusive and applies it only to the settings draft", async () => {
  const loaded = deferred<BssProfile>();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) => {
    if (args.action === "listPresets")
      return Promise.resolve([
        { id: "morning", name: "Morning", updatedAt: 10 },
      ]);
    if (args.action === "loadPreset") return loaded.promise;
    return original(command, args);
  });
  renderMacro();
  await screen.findByLabelText("Gathering field");
  section("Settings");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro settings categories" }),
    ).getByRole("button", { name: "Presets" }),
  );
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro settings" }),
    ).getByRole("button", { name: "Saved presets" }),
  );
  await screen.findByRole("option", { name: "Morning" });
  fireEvent.change(screen.getByLabelText("Saved Macro preset"), {
    target: { value: "morning" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Load into settings" }));
  await waitFor(() =>
    expect(
      mocks.invoke.mock.calls.some(([, args]) => args.action === "loadPreset"),
    ).toBe(true),
  );
  expect(startButton().disabled).toBe(true);
  settingsProfiles();
  expect(screen.getByRole("button", { name: "Import profile" })).toHaveProperty(
    "disabled",
    true,
  );
  section("Gather");
  expect(
    screen.getByLabelText("Gathering field").closest("fieldset"),
  ).toHaveProperty("disabled", true);
  await act(async () =>
    loaded.resolve({ ...defaultBssProfile(), field: "Cactus" }),
  );
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Cactus");
  expect(saveCalls()).toHaveLength(0);
  expect(startButton().disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Refresh macro status" }));
  await waitFor(() =>
    expect(
      mocks.invoke.mock.calls.filter(([, args]) => args.action === "snapshot")
        .length,
    ).toBeGreaterThan(1),
  );
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Cactus");
});

it("keeps pending imports busy across sections and blocks every alternate input entry point", async () => {
  const saved = deferred<BssProfile>();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "saveProfile" ? saved.promise : original(command, args),
  );
  renderMacro();
  await screen.findByLabelText("Gathering field");
  settingsProfiles();
  const imported = { ...defaultBssProfile(), field: "Cactus" };
  importProfile(imported);
  await waitFor(() => expect(saveCalls()).toHaveLength(1));
  expect(startButton().disabled).toBe(true);
  section("Gather");
  expect(startButton().disabled).toBe(true);
  expect(
    (
      screen
        .getByLabelText("Gathering field")
        .closest("fieldset") as HTMLFieldSetElement
    ).disabled,
  ).toBe(true);
  section("Tools");
  fireEvent.change(screen.getByLabelText("Saved macro"), {
    target: { value: "saved-route" },
  });
  expect(
    (screen.getByRole("button", { name: "Start macro" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "Record client" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole("button", {
        name: "Play saved macro",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  settingsProfiles();
  expect(
    screen.getByRole("button", { name: "Importing profile…" }),
  ).toBeTruthy();
  profiles["account-one"] = imported;
  await act(async () => saved.resolve(imported));
  expect(
    screen.getByText("Profile imported and saved for the selected account."),
  ).toBeTruthy();
  section("Gather");
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Cactus");
  expect(startButton().disabled).toBe(false);
  expect(
    mocks.invoke.mock.calls.filter(([, args]) =>
      [
        "prepareClient",
        "focusClient",
        "start",
        "startBss",
        "recordStart",
        "resume",
      ].includes(args.action),
    ),
  ).toHaveLength(0);
});

it("clears only the imported account's draft when an old import finishes", async () => {
  const saved = deferred<BssProfile>();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "saveProfile" ? saved.promise : original(command, args),
  );
  renderMacro();
  const select = (value: string) =>
    fireEvent.change(screen.getByLabelText("Macro account"), {
      target: { value },
    });
  fireEvent.change(await screen.findByLabelText("Gathering field"), {
    target: { value: "Rose" },
  });
  select("account-two");
  fireEvent.change(screen.getByLabelText("Gathering field"), {
    target: { value: "Bamboo" },
  });
  select("account-one");
  settingsProfiles();
  const imported = { ...defaultBssProfile(), field: "Cactus" };
  importProfile(imported);
  await waitFor(() => expect(saveCalls()).toHaveLength(1));
  select("account-two");
  section("Gather");
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Bamboo");
  expect(startButton().disabled).toBe(true);
  profiles["account-one"] = imported;
  await act(async () => saved.resolve(imported));
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Bamboo");
  expect(
    screen.queryByText("Profile imported and saved for the selected account."),
  ).toBeNull();
  expect(startButton().disabled).toBe(false);
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  select("account-one");
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Cactus",
  );
  expect(screen.getByRole("button", { name: "Save profile" })).toBeTruthy();
  expect(saveCalls()).toHaveLength(1);
});

it("preserves a normalized imported profile when an earlier snapshot arrives late", async () => {
  vi.useFakeTimers();
  const saved = deferred<BssProfile>();
  const oldPoll = deferred<MacroSnapshot>();
  const stale = snapshot();
  let polls = 0;
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "saveProfile") return saved.promise;
    if (args.action === "snapshot") {
      polls += 1;
      return polls === 2 ? oldPoll.promise : snapshot();
    }
    return null;
  });
  await act(async () => {
    renderMacro();
  });
  settingsProfiles();
  const imported = { ...defaultBssProfile(), field: "Cactus", rows: 6 };
  await act(async () => {
    importProfile(imported);
  });
  expect(saveCalls()).toHaveLength(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(polls).toBe(2);
  profiles["account-one"] = imported;
  await act(async () => saved.resolve(imported));
  await act(async () => oldPoll.resolve(stale));
  section("Gather");
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Cactus");
});

it("uses the committed account cache when switching back before another poll", async () => {
  vi.useFakeTimers();
  const saved = deferred<BssProfile>();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "saveProfile" ? saved.promise : original(command, args),
  );
  await act(async () => {
    renderMacro();
  });
  settingsProfiles();
  const imported = { ...defaultBssProfile(), field: "Cactus" };
  await act(async () => {
    importProfile(imported);
  });
  expect(saveCalls()).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Macro account"), {
    target: { value: "account-two" },
  });
  profiles["account-one"] = imported;
  await act(async () => saved.resolve(imported));
  section("Gather");
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Clover");
  fireEvent.change(screen.getByLabelText("Macro account"), {
    target: { value: "account-one" },
  });
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Cactus");
  expect(
    mocks.invoke.mock.calls.filter(([, args]) => args.action === "snapshot"),
  ).toHaveLength(1);
  expect(
    screen.queryByText("Profile imported and saved for the selected account."),
  ).toBeNull();
});

it("keeps an imported profile authorized when an existing macro is paused during saving", async () => {
  runtimes = [
    {
      id: 7,
      accountId: "account-one",
      sessionId: "client-one",
      programId: "saved-route",
      state: "running",
      actionIndex: 0,
      loop: 1,
      elapsedMs: 1000,
      heldKeys: 0,
      heldButtons: 0,
      target: {
        pid: 200,
        windowId: 77,
        focused: true,
        minimized: false,
        visible: true,
        width: 800,
        height: 600,
      },
    },
  ];
  const saved = deferred<BssProfile>();
  const paused = deferred<null>();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) => {
    if (args.action === "saveProfile") return saved.promise;
    if (args.action === "pause") return paused.promise;
    return original(command, args);
  });
  renderMacro();
  await screen.findByLabelText("Gathering field");
  settingsProfiles();
  const imported = { ...defaultBssProfile(), field: "Cactus" };
  importProfile(imported);
  await waitFor(() => expect(saveCalls()).toHaveLength(1));
  section("Status");
  fireEvent.click(
    within(screen.getByRole("article")).getByRole("button", {
      name: "Pause",
    }),
  );
  expect(
    mocks.invoke.mock.calls.some(([, args]) => args.action === "pause"),
  ).toBe(true);
  await act(async () => paused.resolve(null));
  profiles["account-one"] = imported;
  await act(async () => saved.resolve(imported));
  expect(
    screen.getByText("Profile imported and saved for the selected account."),
  ).toBeTruthy();
  section("Gather");
  expect(
    (screen.getByLabelText("Gathering field") as HTMLSelectElement).value,
  ).toBe("Cactus");
});
