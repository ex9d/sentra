import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

function render(ui: ReactElement) {
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return rtlRender(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queries}>{children}</QueryClientProvider>
    ),
  });
}
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeEvent, NativeSession } from "@renderer/api/native";
import { AccountStatus, type Account } from "@renderer/types";
import MacroTab from "./MacroTab";
import type { MacroCommand } from "./api";
import { fieldFromProfile } from "./gatherFieldSettings";
import type {
  BssProfile,
  CollectionSchedule,
  MacroRuntime,
  MacroSnapshot,
  PlanterSchedule,
} from "./types";
import { defaultBssProfile } from "./types";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), events: vi.fn() }));
vi.mock("@renderer/api/native", () => ({
  invokeNative: mocks.invoke,
  onNativeEvent: mocks.events,
}));
let receiveEvent: (event: NativeEvent) => void;

const client = (
  accountId = "account-one",
  id = "client-one",
): NativeSession => ({
  id,
  accountId,
  username: "BeeKeeper",
  userId: "123",
  placeId: 1537690962,
  jobId: null,
  process: {
    pid: 200,
    startedAt: 1,
    name: "Roblox",
    executable: "Roblox",
    cpuPercent: 1,
    memoryBytes: 1024,
  },
  trackerId: 1,
  logFile: null,
  startedAt: 1,
  status: "running",
  restartCount: 0,
  restartAttempts: 0,
  lastError: null,
  retryAt: null,
  antiAfkEnabled: false,
  lastAntiAfkAt: null,
});
const account = (id: string, username: string): Account => ({
  id,
  username,
  displayName: username,
  userId: "123",
  status: AccountStatus.Offline,
  notes: "",
  avatarUrl: "",
  lastActive: "",
  robuxBalance: 0,
  friendCount: 0,
  followerCount: 0,
  followingCount: 0,
});
const accounts = [
  account("account-one", "BeeKeeper"),
  account("account-two", "SecondKeeper"),
];
const snapshot = (sessions = [client()]): MacroSnapshot => ({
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
  sessions,
  programs: [
    {
      version: 2,
      id: "saved-one",
      name: "Gather route",
      actions: [{ kind: "wait", durationMs: 100 }],
      speed: 1,
      loops: 1,
    },
  ],
  profiles: {},
  accountSettings: {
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
      keyDelayMs: 50,
      sprinklerSlot: 2,
      navigation: {
        enabled: false,
        preferredHiveSlot: 1,
        beeCount: 25,
        maxResets: 5,
      },
    },
  },
  templates: [],
  runtimes: [],
  recording: null,
  logs: [],
});
const called = (action: string) =>
  mocks.invoke.mock.calls.some(([, args]) => args.action === action);
const startActions = () =>
  mocks.invoke.mock.calls
    .map(([, args]) => args.action)
    .filter((action) =>
      [
        "prepareClient",
        "focusClient",
        "start",
        "startBss",
        "recordStart",
        "resume",
      ].includes(action),
    );
const focusedClient = (args: MacroCommand) => ({
  sessionId: args.sessionId ?? "client-one",
  accountId: args.accountId ?? "account-one",
  contextId: args.contextId ?? 7,
  target: {
    pid: 200,
    windowId: 77,
    focused: true,
    minimized: false,
    visible: true,
    width: 800,
    height: 600,
  },
});
const runtime = (
  state: MacroRuntime["state"] = "running",
  accountId = "account-one",
  id = 7,
): MacroRuntime => ({
  id,
  accountId,
  sessionId: "client-one",
  programId: "saved-one",
  state,
  actionIndex: 0,
  loop: 1,
  elapsedMs: 1000,
  heldKeys: 0,
  heldButtons: 0,
  target: focusedClient({ action: "focusClient" }).target,
});

beforeEach(() => {
  mocks.events.mockReset().mockImplementation((handler) => {
    receiveEvent = handler;
    return () => {};
  });
  mocks.invoke.mockReset().mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot();
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "saveProfile") return args.profile;
    if (args.action === "saveAccountSettings") return args.program;
    if (args.action === "prepareClient") return client(args.accountId);
    if (args.action === "focusClient") return focusedClient(args);
    return null;
  });
});

it("shows actual preparation stages, ignores unrelated clients and cancels without playback", async () => {
  let finish: ((client: NativeSession) => void) | undefined;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "prepareClient"
      ? new Promise<NativeSession>((resolve) => {
          finish = resolve;
        })
      : original(command, args),
  );
  await universal();
  fireEvent.click(playButton());
  await screen.findByRole("status", { name: "Roblox connection" });
  const emit = (
    accountId: string,
    preparationId: number,
    message: string,
    phase = "waitingForLog",
  ) =>
    act(() =>
      receiveEvent({
        name: "macro-preparation-progress",
        payload: {
          accountId,
          preparationId,
          phase,
          message,
          elapsedMs: 12000,
          timeoutMs: 120000,
          sessionId: "client-one",
        },
      }),
    );
  emit("account-two", 90, "Wrong account");
  expect(screen.queryByText("Wrong account")).toBeNull();
  emit("account-one", 11, "Requesting a Roblox launch ticket…", "launching");
  expect(screen.getByText("Requesting a Roblox launch ticket…")).toBeTruthy();
  const activeStage = () =>
    within(screen.getByRole("list", { name: "Connection stages" })).getByRole(
      "listitem",
      { current: "step" },
    );
  expect(activeStage().textContent).toBe("3Launch");
  emit("account-one", 11, "Opening Roblox for this account…", "launching");
  expect(screen.getByText("Opening Roblox for this account…")).toBeTruthy();
  expect(activeStage().textContent).toBe("3Launch");
  emit("account-one", 11, "Waiting for this client's log");
  expect(screen.getByText("Waiting for this client's log")).toBeTruthy();
  expect(screen.getByText(/12s \/ 120s/)).toBeTruthy();
  emit("account-one", 10, "Stale result");
  expect(screen.queryByText("Stale result")).toBeNull();
  emit("account-one", 11, "Checking signed-in account", "verifyingAccount");
  expect(screen.getByText("Checking signed-in account")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel start" }));
  await act(async () => {
    finish!(client());
  });
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "cancelPreparation",
    accountId: "account-one",
  });
  expect(called("focusClient")).toBe(false);
  expect(called("start")).toBe(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function universal(
  props: Partial<React.ComponentProps<typeof MacroTab>> = {},
) {
  render(<MacroTab accountId="account-one" accounts={accounts} {...props} />);
  await screen.findByLabelText("Gathering field");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    ).getByRole("button", { name: "Tools" }),
  );
  fireEvent.change(screen.getByLabelText("Saved macro"), {
    target: { value: "saved-one" },
  });
}
function playButton() {
  return screen.getByRole("button", { name: "Start macro" });
}
function readyRuntimeControl(name: "Pause macro" | "Resume macro") {
  // The footer targets the runtime only after the client pin is applied.
  return waitFor(() => {
    const button = screen.getByRole<HTMLButtonElement>("button", { name });
    expect(button.disabled).toBe(false);
    return button;
  });
}
async function beginCountdown(button = playButton()) {
  vi.useFakeTimers();
  await act(async () => {
    fireEvent.click(button);
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByRole("button", { name: "Cancel countdown" })).toBeTruthy();
}

it("opens Gather by default and keeps the global controls available across sections", async () => {
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  const sections = screen.getByRole("navigation", { name: "Macro sections" });
  expect(
    within(sections)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Gather", "Collect", "Planters", "Status", "Tools", "Settings"]);
  expect(
    within(sections)
      .getByRole("button", { name: "Gather" })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(screen.queryByRole("heading", { name: "Clients" })).toBeNull();
  const footer = screen.getByRole("contentinfo");
  expect(
    within(footer).getByRole("button", { name: "Start Bee Swarm" }),
  ).toBeTruthy();
  expect(
    within(footer).getByRole("button", { name: "Pause macro" }),
  ).toBeTruthy();
  expect(
    within(footer).getByRole("button", { name: "Stop this macro" }),
  ).toBeTruthy();
  fireEvent.click(within(sections).getByRole("button", { name: "Status" }));
  expect(screen.getByRole("heading", { name: "Clients" })).toBeTruthy();
  expect(
    within(footer).getByRole("button", { name: "Start Bee Swarm" }),
  ).toBeTruthy();
  fireEvent.click(within(sections).getByRole("button", { name: "Tools" }));
  expect(
    within(screen.getByRole("navigation", { name: "Macro tools" }))
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Recorder", "Capture & detection", "Compatibility"]);
  expect(
    within(footer).getByRole("button", { name: "Start macro" }),
  ).toBeTruthy();
});

it("moves keyboard focus without changing sections and scrolls an opened section to the top", async () => {
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  const sections = within(
    screen.getByRole("navigation", { name: "Macro sections" }),
  );
  const gather = sections.getByRole("button", { name: "Gather" });
  const settings = sections.getByRole("button", { name: "Settings" });
  const workspace = screen.getByRole("region", { name: "Macro workspace" });
  workspace.scrollTop = 280;
  gather.focus();
  fireEvent.keyDown(gather, { key: "ArrowLeft", shiftKey: true });
  expect(document.activeElement).toBe(gather);
  fireEvent.keyDown(gather, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(settings);
  expect(gather.getAttribute("aria-current")).toBe("page");
  expect(workspace.scrollTop).toBe(280);
  fireEvent.click(settings);
  expect(workspace.scrollTop).toBe(0);
  expect(document.activeElement).toBe(settings);
  const categories = within(
    screen.getByRole("navigation", { name: "Macro settings categories" }),
  );
  const macro = categories.getByRole("button", { name: "Macro" });
  const game = categories.getByRole("button", { name: "Game" });
  workspace.scrollTop = 140;
  macro.focus();
  fireEvent.keyDown(macro, { key: "ArrowRight" });
  expect(document.activeElement).toBe(game);
  expect(macro.getAttribute("aria-current")).toBe("page");
  expect(workspace.scrollTop).toBe(140);
  fireEvent.click(game);
  expect(workspace.scrollTop).toBe(0);
  expect(document.activeElement).toBe(game);
  expect(called("saveProfile")).toBe(false);
  expect(called("saveAccountSettings")).toBe(false);
  expect(startActions()).toEqual([]);
});

it.each([
  { automatic: true, otherDue: false, candidate: "Saved Honey Dispenser" },
  { automatic: true, otherDue: true, candidate: "Saved Honey Dispenser" },
  { automatic: false, otherDue: true, candidate: "No eligible visit due" },
])(
  "uses the saved schedule candidate with travel $automatic and second lane due $otherDue",
  async ({ automatic, otherDue, candidate }) => {
    const current = snapshot();
    current.accountSettings["account-one"].navigation!.enabled = automatic;
    current.templates = [1, 2].map((id) => ({
      id,
      name: `Crop ${id}`,
      x: 2,
      y: 2,
      width: 80,
      height: 40,
      bgra: "",
    }));
    const now = Date.parse("2026-12-10T11:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    const first: PlanterSchedule = {
      id: "incomplete",
      name: "Incomplete lane head",
      field: "Clover",
      programId: "",
      builtin: { readyImageId: 1, resultImageId: 1 },
      enabled: true,
      intervalMinutes: 120,
      nextDueAt: now - 45 * 60_000,
      rotation: { lane: 1, startMinute: 600, durationMinutes: 15 },
    };
    current.profiles["account-one"] = {
      ...defaultBssProfile(),
      automaticNavigation: !automatic,
      jobPriority: otherDue ? "collectionsFirst" : "earliestDue",
      planters: [
        first,
        {
          ...first,
          id: "blocked",
          name: "Lane-blocked visit",
          field: "Rose",
          builtin: { readyImageId: 1, resultImageId: 2 },
          nextDueAt: now - 30 * 60_000,
          rotation: { lane: 1, startMinute: 615, durationMinutes: 15 },
        },
        {
          ...first,
          id: "other-lane",
          name: "Ready second lane",
          field: "Bamboo",
          builtin: { readyImageId: 1, resultImageId: 2 },
          nextDueAt: now + (otherDue ? -15 : 30) * 60_000,
          rotation: {
            lane: 2,
            startMinute: otherDue ? 630 : 675,
            durationMinutes: 15,
          },
        },
      ],
      collections: [
        {
          id: "honey",
          name: "Saved Honey Dispenser",
          category: "dispenser",
          builtin: "honeydis",
          programId: "",
          intervalMinutes: 60,
          nextDueAt: now - 5 * 60_000,
          enabled: true,
        },
      ],
    };
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) =>
      args.action === "snapshot"
        ? Promise.resolve(current)
        : original(command, args),
    );
    render(<MacroTab accountId="account-one" accounts={accounts} />);
    await screen.findByLabelText("Gathering field");
    const sections = within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    );
    const status = sections.getByRole("button", { name: "Status" });
    const displayedCandidate = () =>
      screen.getByText("Saved schedule candidate").nextElementSibling
        ?.textContent;
    fireEvent.click(status);
    expect(displayedCandidate()).toBe(candidate);
    if (automatic) {
      fireEvent.click(sections.getByRole("button", { name: "Collect" }));
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Enable Saved Honey Dispenser" }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Open detour preview" }),
      );
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Compare scheduled visits" }),
      );
      const preview = screen.getByRole("status", {
        name: "Schedule-only first candidate",
      });
      expect(preview.textContent).not.toContain("Saved Honey Dispenser");
      if (otherDue) expect(preview.textContent).toContain("Ready second lane");
      fireEvent.click(status);
      expect(displayedCandidate()).toBe(candidate);
    }
    expect(called("saveProfile")).toBe(false);
    expect(called("saveAccountSettings")).toBe(false);
    expect(startActions()).toEqual([]);
  },
);

it("links collection setup to Gather travel and recording tools without losing edits or starting playback", async () => {
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  const sections = within(
    screen.getByRole("navigation", { name: "Macro sections" }),
  );
  const collect = sections.getByRole("button", { name: "Collect" });
  const openRecordedRoutines = () =>
    fireEvent.click(
      screen.getByText("Recorded routines", { selector: "summary" }),
    );
  fireEvent.click(collect);
  openRecordedRoutines();
  fireEvent.click(screen.getByRole("button", { name: "Add recorded routine" }));
  expect(screen.getByLabelText("Recorded hive round trip")).toHaveProperty(
    "value",
    "",
  );
  fireEvent.change(screen.getByLabelText("Routine name"), {
    target: { value: "Untimed collection" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Gather travel settings" }),
  );
  expect(screen.getByLabelText("Hive-to-field route")).toBeTruthy();
  expect(screen.getByLabelText("Field-to-hive route")).toBeTruthy();
  fireEvent.click(collect);
  openRecordedRoutines();
  fireEvent.click(screen.getByRole("button", { name: "Open recording tools" }));
  expect(
    screen.getByRole("button", { name: "Recorder", current: "page" }),
  ).toBeTruthy();
  fireEvent.click(collect);
  expect(
    screen.getByRole("region", { name: "Untimed collection" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  expect(called("saveProfile")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("opens Routing on the first Gather card that blocks a recorded collection", async () => {
  const current = snapshot();
  const outbound = current.programs[0];
  current.programs.push(
    { ...outbound, id: "return", name: "Return to hive" },
    { ...outbound, id: "repeat", name: "Two-pass return", loops: 2 },
    { ...outbound, id: "fast", name: "Double speed", speed: 2 },
    {
      ...outbound,
      id: "held",
      name: "Unreleased key",
      actions: [{ kind: "keyDown", key: 26 }],
    },
    {
      ...outbound,
      id: "foreign",
      name: "Other account",
      accountId: "account-two",
    },
    {
      ...outbound,
      id: "collection",
      name: "Hive round trip",
      accountId: "account-one",
    },
  );
  const profile = {
    ...defaultBssProfile(),
    routeProgramId: outbound.id,
    returnProgramId: "return",
  };
  current.profiles["account-one"] = {
    ...profile,
    fieldRotation: [
      fieldFromProfile({ ...profile, field: "Clover" }, "clover"),
      fieldFromProfile(
        { ...profile, field: "Bamboo", returnProgramId: "repeat" },
        "bamboo",
      ),
    ],
    collections: [
      {
        id: "trip",
        name: "My collection",
        programId: "collection",
        category: "misc",
        intervalMinutes: 83,
        nextDueAt: 0,
        enabled: false,
      },
    ],
  };
  current.profiles["account-two"] = {
    ...profile,
    fieldRotation: [
      fieldFromProfile(
        { ...profile, field: "Rose", returnProgramId: "foreign" },
        "rose",
      ),
      fieldFromProfile({ ...profile, field: "Sunflower" }, "bamboo"),
    ],
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args: MacroCommand) =>
    args.action === "snapshot"
      ? structuredClone(current)
      : original(command, args),
  );

  const { rerender } = render(
    <MacroTab accountId="account-one" accounts={accounts} />,
  );
  await screen.findByLabelText("Gathering field");
  const collect = screen.getByRole("button", { name: "Collect" });
  fireEvent.click(collect);
  fireEvent.click(
    screen.getByText("Recorded routines", { selector: "summary" }),
  );
  const checklist = screen.getByRole("region", {
    name: "Recorded travel checklist",
  });
  expect(checklist.textContent).toContain(
    "2. Bamboo needs a field-to-hive route.",
  );
  expect(
    screen.getByRole("checkbox", { name: "Enable My collection" }),
  ).toHaveProperty("disabled", true);
  const workspace = screen.getByRole("region", { name: "Macro workspace" });
  workspace.scrollTop = 420;
  fireEvent.click(
    screen.getByRole("button", { name: "Gather travel settings" }),
  );
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Recorded travel for Bamboo" }),
  );
  expect(workspace.scrollTop).toBe(420);
  const inbound = screen.getByLabelText<HTMLSelectElement>(
    "Field-to-hive route",
  );
  expect(inbound.value).toBe("repeat");
  expect(inbound.selectedOptions[0].disabled).toBe(true);
  expect(inbound.selectedOptions[0].text).toBe("Unavailable recording");
  expect(inbound.getAttribute("aria-invalid")).toBe("true");
  expect([...inbound.options].map(({ value }) => value)).toEqual([
    "",
    "repeat",
    outbound.id,
    "return",
    "collection",
  ]);
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  rerender(<MacroTab accountId="account-two" accounts={accounts} />);
  await screen.findByRole("heading", { name: "Recorded travel for Rose" });
  expect(screen.getByLabelText("Field-to-hive route")).toHaveProperty(
    "value",
    "foreign",
  );
  rerender(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByRole("heading", { name: "Recorded travel for Bamboo" });
  fireEvent.change(screen.getByLabelText("Field-to-hive route"), {
    target: { value: "return" },
  });
  fireEvent.click(collect);
  expect(screen.getByText("2/2 cards ready")).toBeTruthy();
  expect(
    screen.getByRole("checkbox", { name: "Enable My collection" }),
  ).toHaveProperty("disabled", false);
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  expect(called("saveProfile")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("keeps default Planter and Collection drafts while Routing changes take effect only on Save", async () => {
  const current = snapshot();
  current.capabilities.capture = true;
  current.templates = ["Ready label", "Result label"].map((name, index) => ({
    id: index + 1,
    name,
    width: 44,
    height: 15,
    x: 2,
    y: 2,
    bgra: "",
  }));
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args: MacroCommand) => {
    if (args.action === "snapshot") return structuredClone(current);
    const result = await original(command, args);
    // A snapshot started after Save must see the committed Game settings.
    if (args.action === "saveAccountSettings" && args.accountId)
      current.accountSettings![args.accountId] = structuredClone(result);
    return result;
  });
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  const go = (name: string) =>
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Macro sections" }),
      ).getByRole("button", { name }),
    );
  const automatic = () =>
    screen.getByRole("checkbox", { name: "Automatic hive and field travel" });
  const openRouting = (
    scope: typeof screen | ReturnType<typeof within> = screen,
  ) => {
    fireEvent.click(scope.getByRole("button", { name: "Open Game → Routing" }));
    expect(
      screen.getByRole("button", { name: "Routing", current: "page" }),
    ).toBeTruthy();
    expect(called("saveAccountSettings")).toBe(false);
    expect(called("saveProfile")).toBe(false);
  };

  go("Collect");
  fireEvent.click(screen.getByRole("button", { name: "Add routine" }));
  expect(screen.queryByText("Unsaved profile")).toBeNull();
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search destinations" }),
    {
      target: { value: "night memory" },
    },
  );
  const picker = within(
    screen.getByRole("region", { name: "Choose a destination" }),
  );
  fireEvent.click(picker.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Unsaved profile")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add routine" }));
  fireEvent.click(screen.getByRole("button", { name: "Night Memory Match" }));
  expect(screen.getByText("Unsaved profile")).toBeTruthy();
  expect(screen.getByText(/You’re editing a profile draft/)).toBeTruthy();
  expect(screen.getByLabelText("Minutes between attempts")).toHaveProperty(
    "value",
    "120",
  );
  fireEvent.change(screen.getByLabelText("Minutes between attempts"), {
    target: { value: "137" },
  });
  const collectionEnable = () =>
    screen.getByRole("checkbox", { name: "Enable Night Memory Match" });
  expect(collectionEnable()).toHaveProperty("disabled", true);
  openRouting();
  expect(automatic()).toHaveProperty("checked", false);
  fireEvent.click(automatic());
  go("Collect");
  expect(collectionEnable()).toHaveProperty("disabled", true);

  go("Planters");
  fireEvent.click(screen.getByRole("button", { name: "Add daily block" }));
  const editor = () =>
    within(screen.getByRole("dialog", { name: "Edit planter" }));
  fireEvent.change(editor().getByLabelText("Planter field"), {
    target: { value: "Pepper" },
  });
  fireEvent.change(editor().getByLabelText("Ready image"), {
    target: { value: "1" },
  });
  fireEvent.change(editor().getByLabelText("Result image"), {
    target: { value: "2" },
  });
  expect(
    editor().getByText("Hive → Pepper → reset to owned hive"),
  ).toBeTruthy();
  expect(editor().getByRole("checkbox", { name: "Enabled" })).toHaveProperty(
    "disabled",
    true,
  );
  openRouting(editor());
  expect(screen.queryByRole("dialog", { name: "Edit planter" })).toBeNull();
  expect(automatic()).toHaveProperty("checked", true);
  fireEvent.click(screen.getByRole("button", { name: "Save game settings" }));
  await screen.findByText("Game settings saved for this account.");

  go("Planters");
  fireEvent.click(
    within(
      screen.getByRole("group", { name: "Lane 1 block editors" }),
    ).getByRole("button", { name: /^Edit Planter 1/ }),
  );
  expect(editor().getByLabelText("Result image")).toHaveProperty("value", "2");
  expect(editor().getByRole("checkbox", { name: "Enabled" })).toHaveProperty(
    "disabled",
    false,
  );
  expect(editor().getByRole("checkbox", { name: "Enabled" })).toHaveProperty(
    "checked",
    false,
  );
  fireEvent.click(editor().getByRole("button", { name: "Done" }));
  go("Collect");
  expect(collectionEnable()).toHaveProperty("disabled", false);
  expect(collectionEnable()).toHaveProperty("checked", false);
  fireEvent.click(
    screen.getByRole("button", { name: "Edit Night Memory Match" }),
  );
  expect(screen.getByLabelText("Collection target")).toHaveProperty(
    "value",
    "nightmm",
  );
  expect(screen.getByLabelText("Minutes between attempts")).toHaveProperty(
    "value",
    "137",
  );
  expect(
    mocks.invoke.mock.calls.filter(
      ([, args]) => args.action === "saveAccountSettings",
    ),
  ).toHaveLength(1);
  expect(called("saveProfile")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("keeps a collection's timer on rename and displays the committed timer after saving and reloading", async () => {
  const current = snapshot();
  current.accountSettings!["account-one"].navigation!.enabled = true;
  const initialDue = Date.parse("2099-12-09T10:00:00Z");
  const committedDue = initialDue + 3600_000;
  const job: CollectionSchedule = {
    id: "honey",
    name: "Honey Dispenser",
    programId: "",
    builtin: "honeydis",
    category: "dispenser",
    enabled: true,
    intervalMinutes: 83,
    nextDueAt: initialDue,
  };
  current.profiles["account-one"] = {
    ...defaultBssProfile(),
    collections: [job],
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args: MacroCommand) => {
    if (args.action === "snapshot") return structuredClone(current);
    if (args.action === "saveProfile") {
      const updated = structuredClone(args.profile as BssProfile);
      updated.collections![0].nextDueAt = committedDue;
      current.profiles["account-one"] = updated;
      return updated;
    }
    return original(command, args);
  });
  const openCollections = async () => {
    const view = render(
      <MacroTab accountId="account-one" accounts={accounts} />,
    );
    await screen.findByLabelText("Gathering field");
    fireEvent.click(screen.getByRole("button", { name: "Collect" }));
    return view;
  };
  const view = await openCollections();
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit Honey Dispenser" }),
  );
  fireEvent.change(screen.getByLabelText("Routine name"), {
    target: { value: "My dispenser" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByRole("button", { name: "Save profile" });
  const save = mocks.invoke.mock.calls.find(
    ([, args]) => args.action === "saveProfile",
  )?.[1];
  expect(save).toMatchObject({
    profile: { collections: [{ ...job, name: "My dispenser" }] },
    profileBase: { collections: [job] },
  });
  const committedTime = () =>
    screen.getByRole("region", { name: "My dispenser" }).querySelector("time")
      ?.dateTime;
  expect(committedTime()).toBe(new Date(committedDue).toISOString());
  view.unmount();
  await openCollections();
  await screen.findByRole("button", { name: "Edit My dispenser" });
  expect(committedTime()).toBe(new Date(committedDue).toISOString());
  expect(screen.queryByLabelText("Routine name")).toBeNull();
  expect(startActions()).toEqual([]);
});

it("keeps separate Gather, Collection and Planter drafts with the original timer baseline when switching accounts", async () => {
  const current = snapshot();
  const due = Date.parse("2099-12-09T10:00:00Z");
  const advancedDue = due + 3600_000;
  const job: CollectionSchedule = {
    id: "honey",
    name: "Honey Dispenser",
    programId: "",
    builtin: "honeydis",
    category: "dispenser",
    enabled: true,
    intervalMinutes: 83,
    nextDueAt: due,
  };
  current.accountSettings!["account-one"].navigation!.enabled = true;
  current.capabilities.capture = true;
  current.profiles["account-one"] = {
    ...defaultBssProfile(),
    collections: [job],
  };
  current.profiles["account-two"] = { ...defaultBssProfile(), field: "Clover" };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args: MacroCommand) => {
    if (args.action === "snapshot") return structuredClone(current);
    if (args.action === "saveProfile") {
      const saved = structuredClone(args.profile as BssProfile);
      saved.collections![0].nextDueAt = advancedDue;
      current.profiles[args.accountId!] = saved;
      return saved;
    }
    return original(command, args);
  });
  render(
    <MacroTab
      accounts={accounts}
      selectedAccountIds={["account-one", "account-two"]}
    />,
  );
  const open = (name: string) =>
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Macro sections" }),
      ).getByRole("button", { name }),
    );
  const select = (value: string) =>
    fireEvent.change(screen.getByLabelText("Macro account"), {
      target: { value },
    });
  const field = () => screen.getByLabelText("Gathering field");

  fireEvent.change(await screen.findByLabelText("Gathering field"), {
    target: { value: "Rose" },
  });
  open("Collect");
  fireEvent.click(screen.getByRole("button", { name: "Edit Honey Dispenser" }));
  fireEvent.change(screen.getByLabelText("Routine name"), {
    target: { value: "My Honey Dispenser" },
  });
  open("Planters");
  fireEvent.click(screen.getByRole("button", { name: "Add daily block" }));
  const planter = within(
    await screen.findByRole("dialog", { name: "Edit planter" }),
  );
  fireEvent.change(planter.getByLabelText("Planter name"), {
    target: { value: "First account rotation" },
  });
  fireEvent.click(planter.getByRole("button", { name: "Done" }));

  select("account-two");
  open("Gather");
  expect(field()).toHaveProperty("value", "Clover");
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  fireEvent.change(field(), { target: { value: "Bamboo" } });
  current.profiles["account-one"].collections = [
    { ...job, nextDueAt: advancedDue },
  ];
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh macro status" }),
    );
  });

  select("account-one");
  expect(field()).toHaveProperty("value", "Rose");
  open("Planters");
  expect(
    within(
      screen.getByRole("group", { name: "Lane 1 block editors" }),
    ).getByRole("button", { name: /^Edit First account rotation/ }),
  ).toBeTruthy();
  open("Collect");
  const collection = () =>
    screen.getByRole("region", { name: "My Honey Dispenser" });
  expect(collection().querySelector("time")?.dateTime).toBe(
    new Date(due).toISOString(),
  );
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save).toHaveProperty("disabled", false);
  await act(async () => fireEvent.click(save));
  expect(screen.getByRole("button", { name: "Save profile" })).toHaveProperty(
    "disabled",
    false,
  );
  const writes = mocks.invoke.mock.calls.filter(
    ([, args]) => args.action === "saveProfile",
  );
  expect(writes).toHaveLength(1);
  expect(writes[0][1]).toMatchObject({
    accountId: "account-one",
    profile: {
      field: "Rose",
      collections: [{ ...job, name: "My Honey Dispenser" }],
      planters: [{ name: "First account rotation" }],
    },
    profileBase: { collections: [job], planters: [] },
  });
  expect(collection().querySelector("time")?.dateTime).toBe(
    new Date(advancedDue).toISOString(),
  );
  select("account-two");
  open("Gather");
  expect(field()).toHaveProperty("value", "Bamboo");
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  expect(
    within(screen.getByLabelText("Macro account"))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["BeeKeeper", "SecondKeeper · unsaved"]);
  expect(called("cancelPreparation")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("commits a late save only to its original account without replacing another draft or showing its notice", async () => {
  const current = snapshot();
  current.profiles["account-two"] = { ...defaultBssProfile(), field: "Clover" };
  let finish!: () => void;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args: MacroCommand) => {
    if (args.action === "snapshot")
      return Promise.resolve(structuredClone(current));
    if (args.action === "saveProfile")
      return new Promise<BssProfile>((resolve) => {
        finish = () => {
          const saved = { ...args.profile!, gatherSeconds: 240 };
          current.profiles[args.accountId!] = saved;
          resolve(saved);
        };
      });
    return original(command, args);
  });
  const tab = (accountId: string) => (
    <MacroTab accountId={accountId} accounts={accounts} />
  );
  const { rerender } = render(tab("account-two"));
  fireEvent.change(await screen.findByLabelText("Gathering field"), {
    target: { value: "Bamboo" },
  });
  rerender(tab("account-one"));
  fireEvent.change(screen.getByLabelText("Gathering field"), {
    target: { value: "Rose" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(called("saveProfile")).toBe(true);
  rerender(tab("account-two"));
  await act(async () => finish());
  expect(screen.queryByText("Account profile saved.")).toBeNull();
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Bamboo",
  );
  expect(screen.getByRole("button", { name: "Save changes" })).toHaveProperty(
    "disabled",
    false,
  );
  rerender(tab("account-one"));
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Rose",
  );
  expect(screen.getByRole("button", { name: "Save profile" })).toBeTruthy();
  expect(startActions()).toEqual([]);
});

it("exposes unsaved profile actions in Tools and discards only after confirmation", async () => {
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  fireEvent.change(await screen.findByLabelText("Gathering field"), {
    target: { value: "Rose" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Tools" }));
  expect(screen.getByRole("button", { name: "Save changes" })).toHaveProperty(
    "disabled",
    false,
  );
  const discard = screen.getByRole("button", {
    name: "Discard profile changes",
  });
  fireEvent.click(discard);
  const dialog = () =>
    within(screen.getByRole("dialog", { name: "Discard profile changes?" }));
  fireEvent.click(dialog().getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  fireEvent.click(discard);
  fireEvent.click(dialog().getByRole("button", { name: "Discard changes" }));
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Gather" }));
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Sunflower",
  );
  expect(called("saveProfile")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("keeps keyboard focus in Macro when saving removes the Tools profile action", async () => {
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  fireEvent.change(await screen.findByLabelText("Gathering field"), {
    target: { value: "Rose" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Tools" }));
  const save = screen.getByRole("button", { name: "Save changes" });
  save.focus();
  fireEvent.click(save);
  await screen.findByText("Account profile saved.");
  expect(save.isConnected).toBe(false);
  const heading = screen.getByRole("heading", { name: "Macro", level: 1 });
  expect(document.activeElement === heading).toBe(true);
  expect(startActions()).toEqual([]);
});

it("does not let a slower poll replace the newer manually refreshed profile", async () => {
  vi.useFakeTimers();
  const initial = snapshot();
  const stale = structuredClone(initial);
  stale.profiles["account-one"] = { ...defaultBssProfile(), field: "Clover" };
  const fresh = structuredClone(initial);
  fresh.profiles["account-one"] = { ...defaultBssProfile(), field: "Bamboo" };
  let finish!: (data: MacroSnapshot) => void;
  const oldPoll = new Promise<MacroSnapshot>((resolve) => {
    finish = resolve;
  });
  let reads = 0;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args: MacroCommand) => {
    if (args.action !== "snapshot") return original(command, args);
    reads += 1;
    return reads === 2
      ? oldPoll
      : Promise.resolve(reads === 1 ? initial : fresh);
  });
  await act(async () => {
    render(<MacroTab accountId="account-one" accounts={accounts} />);
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(reads).toBe(2);
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh macro status" }),
    );
  });
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Bamboo",
  );
  await act(async () => finish(stale));
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Bamboo",
  );
  expect(reads).toBe(3);
});

it("allows a pending field paste to finish across an unchanged snapshot", async () => {
  vi.useFakeTimers();
  const current = snapshot();
  current.profiles["account-one"] = defaultBssProfile();
  let finish!: () => void;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args: MacroCommand) => {
    if (args.action === "snapshot")
      return Promise.resolve(structuredClone(current));
    if (args.action === "pasteField")
      return new Promise((resolve) => {
        finish = () =>
          resolve(
            fieldFromProfile(
              { ...defaultBssProfile(), field: "Rose" },
              "pasted-rose",
            ),
          );
      });
    return original(command, args);
  });
  await act(async () => {
    render(<MacroTab accountId="account-one" accounts={accounts} />);
    await vi.advanceTimersByTimeAsync(0);
  });
  fireEvent.click(
    screen.getByRole("button", {
      name: "Actions for gather field 1: Sunflower",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Paste field" }));
  expect(called("pasteField")).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(
    mocks.invoke.mock.calls.filter(([, args]) => args.action === "snapshot"),
  ).toHaveLength(2);
  await act(async () => finish());
  expect(screen.getByLabelText("Gathering field")).toHaveProperty(
    "value",
    "Rose",
  );
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
});

it("opens the selected planter immediately and retains rotation edits without starting playback", async () => {
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    ).getByRole("button", { name: "Planters" }),
  );
  expect(screen.queryByRole("button", { name: "Planter settings" })).toBeNull();
  expect(screen.queryByRole("dialog", { name: "Edit planter" })).toBeNull();
  const add = screen.getByRole("button", { name: "Add daily block" });
  add.focus();
  fireEvent.click(add);
  const editor = await screen.findByRole("dialog", { name: "Edit planter" });
  expect(within(editor).getByText("Default field route")).toBeTruthy();
  expect(within(editor).queryByLabelText("Planter path")).toBeNull();
  expect(
    within(editor).getByText("Harvest (E)", { selector: "strong" }),
  ).toBeTruthy();
  expect(within(editor).getByText("Needs setup")).toBeTruthy();
  fireEvent.change(within(editor).getByLabelText("Planter name"), {
    target: { value: "Pine planter" },
  });
  fireEvent.change(within(editor).getByLabelText("Start (UTC)"), {
    target: { value: "120" },
  });
  fireEvent.change(within(editor).getByLabelText("Block duration"), {
    target: { value: "60" },
  });
  expect(within(editor).getByText("Visit due at 03:00 UTC")).toBeTruthy();
  fireEvent.click(within(editor).getByRole("button", { name: "Done" }));
  expect(screen.queryByLabelText("Planter name")).toBeNull();
  expect(document.activeElement).toBe(add);
  const lane = screen.getByRole("group", { name: "Planter slot 1" });
  fireEvent.click(
    within(lane).getByRole("button", { name: "Add block to lane 1" }),
  );
  const second = within(
    await screen.findByRole("dialog", { name: "Edit planter" }),
  );
  expect(second.getAllByLabelText("Planter name")).toHaveLength(1);
  fireEvent.change(second.getByLabelText("Planter name"), {
    target: { value: "Next in lane" },
  });
  fireEvent.click(second.getByRole("button", { name: "Done" }));
  const blockEditors = within(lane).getByRole("group", {
    name: "Lane 1 block editors",
  });
  const card = within(blockEditors).getByRole("button", {
    name: /^Edit Pine planter/,
  });
  card.focus();
  fireEvent.click(card);
  expect(screen.getByLabelText("Planter name")).toHaveProperty(
    "value",
    "Pine planter",
  );
  expect(screen.getByLabelText("Block duration")).toHaveProperty("value", "60");
  fireEvent.click(screen.getByRole("button", { name: "Remove planter 1" }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Planter schedule" }),
    ),
  );
  expect(card.isConnected).toBe(false);
  expect(
    within(blockEditors).getByRole("button", { name: /^Edit Next in lane/ }),
  ).toBeTruthy();
  expect(called("saveProfile")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("returns focus to the renamed planter card even if activating it did not focus it", async () => {
  const data = snapshot();
  data.profiles["account-one"] = {
    ...defaultBssProfile(),
    planters: [
      {
        id: "paper",
        name: "Paper Planter",
        field: "Clover",
        programId: "",
        enabled: false,
        intervalMinutes: 120,
        nextDueAt: Date.parse("2099-12-09T10:15:00Z"),
        rotation: { lane: 1, startMinute: 600, durationMinutes: 15 },
      },
    ],
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args: MacroCommand) =>
    args.action === "snapshot"
      ? Promise.resolve(data)
      : original(command, args),
  );
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  fireEvent.click(screen.getByRole("button", { name: "Planters" }));
  const cards = within(
    screen.getByRole("group", { name: "Lane 1 block editors" }),
  );
  const card = cards.getByRole("button", { name: /^Edit Paper Planter/ });
  // Some native webviews do not focus a button on pointer activation.
  screen.getByRole("button", { name: "Daily rotation" }).focus();
  fireEvent.click(card);
  const editor = within(
    await screen.findByRole("dialog", { name: "Edit planter" }),
  );
  fireEvent.click(editor.getByRole("button", { name: "Choose planter type" }));
  fireEvent.click(editor.getByRole("button", { name: "Planter of Plenty" }));
  const done = editor.getByRole("button", { name: "Done" });
  done.focus();
  fireEvent.click(done);
  const renamed = cards.getByRole("button", {
    name: /^Edit Planter of Plenty/,
  });
  expect(renamed).toBe(card);
  expect(document.activeElement).toBe(renamed);
  expect(called("saveProfile")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("keeps launch links scoped to the selected account across settings sections", async () => {
  render(
    <MacroTab
      accounts={accounts}
      selectedAccountIds={["account-one", "account-two"]}
    />,
  );
  await screen.findByLabelText("Gathering field");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    ).getByRole("button", { name: "Settings" }),
  );
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro settings categories" }),
    ).getByRole("button", { name: "Game" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Join" }));
  const target = screen.getByLabelText(
    "Game ID or Roblox link",
  ) as HTMLInputElement;
  fireEvent.change(target, { target: { value: "111111" } });
  fireEvent.change(screen.getByLabelText("Macro account"), {
    target: { value: "account-two" },
  });
  expect(
    (screen.getByLabelText("Game ID or Roblox link") as HTMLInputElement).value,
  ).toBe("");
  fireEvent.change(screen.getByLabelText("Game ID or Roblox link"), {
    target: { value: "222222" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Routing" }));
  expect(
    screen.getByRole("heading", { name: "Gather profile · routes and return" }),
  ).toBeTruthy();
  expect(screen.getByLabelText("Hive-to-field route")).toBeTruthy();
  expect(screen.getByLabelText("Full backpack image")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Join" }));
  fireEvent.change(screen.getByLabelText("Macro account"), {
    target: { value: "account-one" },
  });
  expect(
    (screen.getByLabelText("Game ID or Roblox link") as HTMLInputElement).value,
  ).toBe("111111");
  expect(startActions()).toEqual([]);
});

async function openMacroOptions() {
  await screen.findByLabelText("Gathering field");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    ).getByRole("button", { name: "Settings" }),
  );
}

it("previews time and order against the current account's draft and saved travel without writing or dispatching", async () => {
  const current = snapshot();
  const one = "account-one";
  const two = "account-two";
  current.accountSettings![one].navigation!.enabled = true;
  current.capabilities.capture = true;
  const honey: CollectionSchedule = {
    id: "honey",
    name: "Honey Dispenser",
    category: "dispenser",
    builtin: "honeydis",
    programId: "",
    intervalMinutes: 60,
    nextDueAt: 0,
    enabled: true,
  };
  current.profiles[one] = {
    ...defaultBssProfile(),
    planters: [
      {
        id: "paper",
        name: "Paper Planter",
        field: "Clover",
        programId: "",
        intervalMinutes: 120,
        nextDueAt: Date.now() + 40 * 60_000,
        enabled: true,
        builtin: { readyImageId: 41, resultImageId: 42 },
      },
    ],
    collections: [honey],
  };
  current.profiles[two] = {
    ...defaultBssProfile(),
    automaticNavigation: true,
    collections: [{ ...honey, name: "Second account’s target" }],
  };
  current.templates = [41, 42].map((id) => ({
    id,
    name: `Crop ${id}`,
    width: 60,
    height: 20,
    x: 20,
    y: 10,
    bgra: "",
  }));
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(structuredClone(current))
      : original(command, args),
  );
  render(<MacroTab accounts={accounts} selectedAccountIds={[one, two]} />);
  await openMacroOptions();
  const category = (name: string) =>
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Macro settings categories" }),
      ).getByRole("button", { name }),
    );
  const section = (name: string) =>
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Macro settings" }),
      ).getByRole("button", { name }),
    );
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const candidate = () =>
    within(
      screen.getByRole("status", { name: "Schedule-only first candidate" }),
    );
  const comparison = () =>
    screen.getByRole("list", { name: "First candidate by task order" });
  const toggleComparison = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Compare task orders" }),
    );
  const compareRows = () =>
    within(comparison())
      .getAllByRole("listitem")
      .map((item) => within(item));

  category("Game");
  section("Routing");
  const routing = screen.getByRole("checkbox", {
    name: "Automatic hive and field travel",
  });
  expect(routing).toHaveProperty("checked", true);
  fireEvent.click(routing); // Leave this Game draft unsaved.
  expect(routing).toHaveProperty("checked", false);
  category("Priority");
  section("Detour preview");
  expect(candidate().getByText(honey.name)).toBeTruthy();
  expect(
    screen.getByText("Saved profile timers · Saved Automatic travel"),
  ).toBeTruthy();
  expect(screen.getByText("Waiting")).toBeTruthy();
  toggleComparison();
  expect(compareRows().every((row) => row.queryByText(honey.name))).toBe(true);
  change("Preview time", "60");
  change("Preview task order", "plantersFirst");
  expect(candidate().getByText("Paper Planter")).toBeTruthy();
  const [earliest, planters, collections] = compareRows();
  expect(earliest.getByText("Profile order")).toBeTruthy();
  expect(earliest.getByText(honey.name)).toBeTruthy();
  expect(planters.getByText("Paper Planter")).toBeTruthy();
  expect(collections.getByText(honey.name)).toBeTruthy();
  expect(
    collections.getByText(/Collections take priority when both kinds are due/),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();

  section("Task order");
  expect(screen.getByLabelText("When several routines are due")).toHaveProperty(
    "value",
    "earliestDue",
  );
  change("When several routines are due", "plantersFirst"); // A real profile draft.
  section("Detour preview");
  change("Preview time", "60");
  expect(
    screen.getByText(
      "Unsaved profile draft and its timers · Saved Automatic travel",
    ),
  ).toBeTruthy();
  expect(candidate().getByText("Paper Planter")).toBeTruthy();
  change("Preview task order", "collectionsFirst");
  expect(candidate().getByText(honey.name)).toBeTruthy();
  toggleComparison();
  expect(compareRows()[1].getByText("Profile order")).toBeTruthy();

  change("Macro account", two);
  expect(
    screen.queryByRole("list", { name: "First candidate by task order" }),
  ).toBeNull();
  expect(screen.getByLabelText("Preview task order")).toHaveProperty(
    "value",
    "",
  );
  expect(screen.getByLabelText("Preview time")).toHaveProperty("value", "0");
  expect(candidate().getByText("No eligible visit is due")).toBeTruthy();
  expect(screen.getByText("Second account’s target")).toBeTruthy();
  expect(screen.getByText(/Turn on and save Automatic travel/)).toBeTruthy();
  expect(screen.queryByText("Paper Planter")).toBeNull();
  change("Macro account", one);
  section("Task order");
  expect(screen.getByLabelText("When several routines are due")).toHaveProperty(
    "value",
    "plantersFirst",
  );
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  category("Game");
  section("Routing");
  expect(
    screen.getByRole("checkbox", { name: "Automatic hive and field travel" }),
  ).toHaveProperty("checked", false);
  expect(called("saveProfile")).toBe(false);
  expect(called("saveAccountSettings")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("does not turn a blank Macro start delay into a saved zero", async () => {
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await openMacroOptions();
  const delay = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Start delay (seconds)",
  });
  await waitFor(() => expect(delay.value).toBe("3"));
  fireEvent.change(delay, { target: { value: "" } });
  expect(delay.value).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Save options" }));
  expect(
    screen.getByText(/Start delay.*whole number from 0 to 10/),
  ).toBeTruthy();
  expect(called("savePreferences")).toBe(false);
});

it("lets Macro settings retry a failed preference read without reopening Macro", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementationOnce((command, args) =>
    args.action === "getPreferences"
      ? Promise.reject(new Error("Preferences temporarily unavailable"))
      : invoke(command, args),
  );
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await openMacroOptions();
  const retry = await screen.findByRole("button", { name: "Retry loading" });
  fireEvent.click(retry);
  await waitFor(() =>
    expect(screen.getByLabelText("Start delay (seconds)")).toHaveProperty(
      "value",
      "3",
    ),
  );
  expect(called("savePreferences")).toBe(false);
});

it("keeps recovered Macro defaults as a draft and saves Misc and Capture together only on request", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  let failSave = true;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (args.action === "getPreferences")
      throw new Error("Unreadable preferences");
    if (args.action === "savePreferences") {
      if (failSave) throw new Error("Try again later");
      return args.program.config;
    }
    return invoke(command, args);
  });
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await openMacroOptions();
  fireEvent.click(await screen.findByRole("button", { name: "Use defaults" }));
  expect(screen.getByText("Defaults are a draft until you save.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.getByRole("button", { name: "Retry loading" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Use defaults" }));
  fireEvent.change(screen.getByLabelText("Start delay (seconds)"), {
    target: { value: "0" },
  });
  fireEvent.change(screen.getByLabelText("Load timeout (seconds)"), {
    target: { value: "90" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Capture" }));
  const detection = screen.getByRole("combobox", { name: "Detection rate" });
  expect(detection).toHaveProperty("value", "4");
  fireEvent.change(detection, { target: { value: "1" } });
  expect(called("savePreferences")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Save options" }));
  await screen.findByText(/Options not saved: Try again later/);
  expect(detection).toHaveProperty("value", "1");
  failSave = false;
  fireEvent.click(screen.getByRole("button", { name: "Save options" }));
  await screen.findByText("Saved. Applies on next start.");
  const writes = mocks.invoke.mock.calls.filter(
    ([, args]) => args.action === "savePreferences",
  );
  const expected = [
    "macro_command",
    {
      action: "savePreferences",
      program: {
        config: {
          startDelaySeconds: 0,
          loadTimeoutSeconds: 90,
          detectionFps: 1,
        },
      },
    },
  ];
  expect(writes).toEqual([expected, expected]);
  expect(startActions()).toEqual([]);
});

it("filters actual activity by message, severity and selected account", async () => {
  const data = snapshot();
  data.logs = [
    {
      message: "Connection completed",
      level: "info",
      accountId: "account-one",
    },
    { message: "Connection failed", level: "error", accountId: "account-one" },
    {
      message: "Other account failed",
      level: "error",
      accountId: "account-two",
    },
  ];
  mocks.invoke.mockImplementation(async (_command, args) =>
    args.action === "snapshot" ? data : null,
  );
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    ).getByRole("button", { name: "Status" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Activity log" }));
  fireEvent.change(screen.getByLabelText("Activity level"), {
    target: { value: "error" },
  });
  fireEvent.change(screen.getByLabelText("Activity account"), {
    target: { value: "selected" },
  });
  fireEvent.change(screen.getByLabelText("Search activity"), {
    target: { value: " connection " },
  });
  expect(screen.getByText("Connection failed")).toBeTruthy();
  expect(screen.queryByText("Other account failed")).toBeNull();
  expect(screen.queryByText("Connection completed")).toBeNull();
  expect(screen.getByText("1 of 3 events")).toBeTruthy();
});

it("shows native task labels and finds Cannon check events even when their messages do not name the task", async () => {
  const data = snapshot();
  data.logs = [
    {
      task: "Cannon check",
      message: "The cannon approach did not reacquire its prompt",
      level: "warn",
      accountId: "account-one",
    },
    {
      task: "Cannon check",
      message: "Red Cannon prompt verified; starting the authored launch",
      level: "info",
      accountId: "account-one",
    },
    {
      task: "Cannon check",
      message: "Other client is outside the interaction range",
      level: "warn",
      accountId: "account-two",
    },
    {
      task: "Collection unavailable",
      message: "No interaction prompt was detected",
      level: "warn",
      accountId: "account-one",
    },
  ];
  mocks.invoke.mockImplementation(async (_command, args) =>
    args.action === "snapshot" ? data : null,
  );
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Macro sections" }),
    ).getByRole("button", { name: "Status" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Activity log" }));
  const level = screen.getByLabelText("Activity level");
  fireEvent.change(level, { target: { value: "all" } });
  fireEvent.change(screen.getByLabelText("Search activity"), {
    target: { value: " Cannon CHECK " },
  });
  expect(screen.getAllByText("Cannon check")).toHaveLength(3);
  expect(screen.getByText("3 of 4 events")).toBeTruthy();

  fireEvent.change(level, { target: { value: "warn" } });
  fireEvent.change(screen.getByLabelText("Activity account"), {
    target: { value: "selected" },
  });
  expect(screen.getByText("1 of 4 events")).toBeTruthy();
  expect(screen.getByText("Cannon check")).toBeTruthy();
  expect(
    screen.getByText("The cannon approach did not reacquire its prompt"),
  ).toBeTruthy();
  expect(screen.queryByText("Collection unavailable")).toBeNull();
  expect(startActions()).toEqual([]);
  expect(called("savePreferences")).toBe(false);
});

it("prepares the selected account, counts down, focuses its client, then starts the saved macro", async () => {
  await universal();
  await beginCountdown();
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "prepareClient",
      accountId: "account-one",
      program: expect.objectContaining({ input: "1537690962", bss: false }),
    }),
  );
  expect(startActions()).toEqual(["prepareClient"]);
  expect(called("start")).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2999);
  });
  expect(called("start")).toBe(false);
  expect(called("focusClient")).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "focusClient",
      sessionId: "client-one",
      accountId: "account-one",
      contextId: undefined,
    }),
  );
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "start",
    contextId: 7,
    sessionId: "client-one",
    accountId: "account-one",
    programId: "saved-one",
  });
  expect(startActions()).toEqual(["prepareClient", "focusClient", "start"]);
});

it("saves the Gather profile and focuses the selected client before starting Bee Swarm", async () => {
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot();
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "saveProfile") return args.profile;
    if (args.action === "saveAccountSettings") return args.program;
    if (args.action === "saveProfile") return args.profile;
    if (args.action === "prepareClient") return client(args.accountId);
    if (args.action === "focusClient") return focusedClient(args);
    return null;
  });
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  await screen.findByLabelText("Gathering field");
  await beginCountdown(screen.getByRole("button", { name: "Start Bee Swarm" }));
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "saveProfile",
      accountId: "account-one",
      profile: expect.any(Object),
    }),
  );
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "prepareClient",
      accountId: "account-one",
      program: expect.objectContaining({ input: "1537690962", bss: true }),
    }),
  );
  expect(startActions()).toEqual(["prepareClient"]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "startBss",
      sessionId: "client-one",
      accountId: "account-one",
      profile: expect.any(Object),
    }),
  );
  expect(startActions()).toEqual(["prepareClient", "focusClient", "startBss"]);
});

it("focuses the prepared client before recording input", async () => {
  await universal();
  await beginCountdown(screen.getByRole("button", { name: "Record client" }));
  expect(called("recordStart")).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "recordStart",
    contextId: 7,
    sessionId: "client-one",
    accountId: "account-one",
  });
  expect(startActions()).toEqual([
    "prepareClient",
    "focusClient",
    "recordStart",
  ]);
});

it("launches from Accounts without a pre-existing running session or Watcher", async () => {
  let sessions: NativeSession[] = [];
  const prepared = client("account-one", "fresh-client");
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot(sessions);
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "prepareClient") {
      sessions = [prepared];
      return prepared;
    }
    if (args.action === "focusClient") return focusedClient(args);
    return null;
  });
  await universal({ selectedAccountIds: ["account-one"] });
  expect(screen.queryByText(/launch.*watcher/i)).toBeNull();
  expect((playButton() as HTMLButtonElement).disabled).toBe(false);
  await beginCountdown();
  expect(called("start")).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "start",
    contextId: 7,
    sessionId: "fresh-client",
    accountId: "account-one",
    programId: "saved-one",
  });
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "focusClient",
      sessionId: "fresh-client",
      accountId: "account-one",
      contextId: undefined,
    }),
  );
  expect(startActions()).toEqual(["prepareClient", "focusClient", "start"]);
});

it("keeps an unavailable client pinned across accounts until a replacement is explicitly selected", async () => {
  const replacement = client("account-one", "one-alternate");
  const selected = client("account-one", "one-pinned");
  const other = client("account-two", "two-client");
  let sessions = [replacement, selected, other];
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args: MacroCommand) =>
    args.action === "snapshot"
      ? Promise.resolve(snapshot(sessions))
      : original(command, args),
  );
  render(
    <MacroTab
      accounts={accounts}
      selectedAccountIds={["account-one", "account-two"]}
    />,
  );
  const select = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const start = () => screen.getByRole("button", { name: "Start Bee Swarm" });
  await screen.findByLabelText("Gathering field");
  select("Macro client", selected.id);
  select("Macro account", other.accountId);
  sessions = [replacement, other];
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh macro status" }),
    );
  });
  select("Macro account", selected.accountId);
  expect(screen.getByLabelText("Macro client")).toHaveProperty(
    "value",
    selected.id,
  );
  expect(screen.getByText("Client unavailable")).toBeTruthy();
  expect(start()).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "Tools" }));
  fireEvent.change(screen.getByLabelText("Saved macro"), {
    target: { value: "saved-one" },
  });
  const toolsActions = ["Start macro", "Play saved macro", "Record client"].map(
    (name) => screen.getByRole<HTMLButtonElement>("button", { name }),
  );
  expect(toolsActions.map((action) => action.disabled)).toEqual([
    true,
    true,
    true,
  ]);
  select("Macro client", replacement.id);
  expect(toolsActions.map((action) => action.disabled)).toEqual([
    false,
    false,
    false,
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Gather" }));
  expect(start()).toHaveProperty("disabled", false);
  expect(startActions()).toEqual([]);
});

it.each([
  ["saveProfile", []],
  ["focusClient", ["prepareClient", "focusClient"]],
] as const)(
  "does not advance a pinned start if the client vanishes during %s",
  async (action, sent) => {
    const otherClient = client("account-one", "other-client");
    let sessions = [client(), otherClient];
    let finish: (() => void) | undefined;
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) => {
      if (args.action === "snapshot")
        return Promise.resolve(snapshot(sessions));
      if (args.action === action)
        return new Promise((resolve) => {
          finish = () => resolve(original(command, args));
        });
      return original(command, args);
    });
    vi.useFakeTimers();
    await act(async () => {
      render(<MacroTab accountId="account-one" accounts={accounts} />);
      await vi.advanceTimersByTimeAsync(0);
    });
    const start = screen.getByRole<HTMLButtonElement>("button", {
      name: "Start Bee Swarm",
    });
    await act(async () => {
      fireEvent.click(start);
      await vi.advanceTimersByTimeAsync(action === "focusClient" ? 3000 : 0);
    });
    expect(finish).toBeTypeOf("function");
    sessions = [otherClient];
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("option", { name: "Unavailable" })).toBeTruthy();
    await act(async () => {
      finish!();
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(startActions()).toEqual(sent);
    expect(screen.getByRole("alert").textContent).toContain(
      "client is unavailable",
    );
    const picker = screen.getByLabelText("Macro client");
    expect(picker).toHaveProperty("value", "client-one");
    expect(start.disabled).toBe(true);
    fireEvent.change(picker, { target: { value: otherClient.id } });
    expect(start.disabled).toBe(false);
  },
);

it("can finish an existing recording even when its client pin is unavailable", async () => {
  const current = snapshot([client("account-one", "other-client")]);
  current.runtimes = [runtime()];
  current.recording = 7;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (args.action === "snapshot") return structuredClone(current);
    if (args.action === "recordStop") {
      current.recording = null;
      current.runtimes = [];
      return current.programs[0];
    }
    return original(command, args);
  });
  await universal();
  expect(screen.getByRole("option", { name: "Unavailable" })).toBeTruthy();
  const finish = screen.getByRole<HTMLButtonElement>("button", {
    name: "Finish recording",
  });
  expect(finish.disabled).toBe(false);
  fireEvent.click(finish);
  await screen.findByText(/Recording captured/);
  expect(called("recordStop")).toBe(true);
  expect(startActions()).toEqual([]);
});

it("uses only selected accounts and never falls back to an unrelated running client", async () => {
  const other = client("unselected-account", "unrelated-client");
  const sessions = [other];
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot([...sessions]);
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "prepareClient") {
      const prepared = client(args.accountId, "prepared-selected-client");
      sessions.push(prepared);
      return prepared;
    }
    if (args.action === "focusClient") return focusedClient(args);
    return null;
  });
  await universal({
    accountId: null,
    selectedAccountIds: ["account-two", "account-one"],
  });
  const selection = screen.getByLabelText("Macro account") as HTMLSelectElement;
  expect(Array.from(selection.options, (option) => option.value)).toEqual([
    "account-two",
    "account-one",
  ]);
  fireEvent.change(selection, { target: { value: "account-one" } });
  await beginCountdown();
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "prepareClient",
      accountId: "account-one",
      program: expect.objectContaining({ input: "1537690962", bss: false }),
    }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "start",
    contextId: 7,
    sessionId: "prepared-selected-client",
    accountId: "account-one",
    programId: "saved-one",
  });
  expect(
    mocks.invoke.mock.calls.some(
      ([, args]) => args.sessionId === "unrelated-client",
    ),
  ).toBe(false);
  expect(startActions()).toEqual(["prepareClient", "focusClient", "start"]);
});

it("requires an Accounts selection even when another Roblox client is running", async () => {
  render(<MacroTab accounts={accounts} selectedAccountIds={[]} />);
  await screen.findByLabelText("Gathering field");
  expect(screen.getByText("Choose in Accounts")).toBeTruthy();
  expect(
    (
      screen.getByRole("button", {
        name: "Start Bee Swarm",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(called("prepareClient")).toBe(false);
  expect(called("focusClient")).toBe(false);
});

it("canceling the countdown prevents a prepared client from receiving a start", async () => {
  await universal();
  await beginCountdown();
  fireEvent.click(screen.getByRole("button", { name: "Cancel countdown" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  expect(called("prepareClient")).toBe(true);
  expect(called("focusClient")).toBe(false);
  expect(called("start")).toBe(false);
});

it.each([
  ["saving the Gather profile", "saveProfile", []],
  ["refreshing the prepared client", "snapshot", ["prepareClient"]],
  ["reading start preferences", "getPreferences", ["prepareClient"]],
] as const)(
  "Stop cancels before input while %s",
  async (_stage, action, sent) => {
    const current = snapshot();
    const original = mocks.invoke.getMockImplementation()!;
    let starting = false;
    let finish: (() => void) | undefined;
    mocks.invoke.mockImplementation((command, args: MacroCommand) => {
      const reply = () => {
        if (args.action === "snapshot") return structuredClone(current);
        if (args.action === "saveProfile") {
          current.profiles[args.accountId!] = args.profile!;
          return args.profile;
        }
        return original(command, args);
      };
      if (starting && args.action === action && !finish)
        return new Promise((resolve) => {
          finish = () => resolve(reply());
        });
      return Promise.resolve(reply());
    });
    render(<MacroTab accountId="account-one" accounts={accounts} />);
    const field = await screen.findByLabelText("Gathering field");
    fireEvent.change(field, { target: { value: "Rose" } });
    const start = screen.getByRole<HTMLButtonElement>("button", {
      name: "Start Bee Swarm",
    });
    const stop = screen.getByRole<HTMLButtonElement>("button", {
      name: "Stop this macro",
    });
    vi.useFakeTimers();
    await act(async () => {
      starting = true;
      fireEvent.click(start);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(finish).toBeTypeOf("function");
    const couldStop = !stop.disabled;
    fireEvent.click(stop);
    await act(async () => {
      finish!();
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(startActions()).toEqual(sent);
    expect(couldStop).toBe(true);
    expect(called("cancelPreparation")).toBe(false);
    expect(called("emergencyStop")).toBe(false);
    expect(
      mocks.invoke.mock.calls.filter(
        ([, args]) => args.action === "getPreferences",
      ),
    ).toHaveLength(action === "getPreferences" ? 2 : 1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field).toHaveProperty("value", "Rose");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeTruthy();
    expect(start.disabled).toBe(false);
    expect(stop.disabled).toBe(true);
  },
);

it("cancels a pending Resume without touching its paused runtime", async () => {
  const current = snapshot();
  current.runtimes = [runtime("paused")];
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(structuredClone(current))
      : original(command, args),
  );
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  const resume = await readyRuntimeControl("Resume macro");
  const stop = screen.getByRole<HTMLButtonElement>("button", {
    name: "Stop this macro",
  });
  let finish!: () => void;
  const preferences = new Promise((resolve) => {
    finish = () =>
      resolve({
        startDelaySeconds: 0,
        loadTimeoutSeconds: 120,
        detectionFps: 2,
      });
  });
  const ready = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "getPreferences" ? preferences : ready(command, args),
  );
  fireEvent.click(resume);
  const couldStop = !stop.disabled;
  fireEvent.click(stop);
  await act(async () => finish());
  expect(startActions()).toEqual([]);
  expect(couldStop).toBe(true);
  expect(called("stop")).toBe(false);
  expect(called("pause")).toBe(false);
  expect(called("emergencyStop")).toBe(false);
  expect(called("cancelPreparation")).toBe(false);
  expect(resume.disabled).toBe(false);
});

it("only offers routine Stop again after the submitted Resume has settled", async () => {
  const current = snapshot();
  current.runtimes = [runtime("paused")];
  let finish: (() => void) | undefined;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) => {
    if (args.action === "snapshot")
      return Promise.resolve(structuredClone(current));
    if (args.action === "resume")
      return new Promise((resolve) => {
        finish = () => {
          current.runtimes = [runtime("running")];
          resolve(null);
        };
      });
    return original(command, args);
  });
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  const resume = await readyRuntimeControl("Resume macro");
  const stop = screen.getByRole<HTMLButtonElement>("button", {
    name: "Stop this macro",
  });
  await beginCountdown(resume);
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(startActions()).toEqual(["focusClient", "resume"]);
  expect(stop.disabled).toBe(true);
  fireEvent.click(stop);
  expect(called("stop")).toBe(false);
  expect(called("cancelPreparation")).toBe(false);
  expect(called("emergencyStop")).toBe(false);
  await act(async () => finish!());
  expect(stop.disabled).toBe(false);
  await act(async () => fireEvent.click(stop));
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "stop",
    contextId: 7,
  });
});

it("ignores a client preparation result that arrives after cancellation", async () => {
  let resolveClient!: (value: NativeSession) => void;
  const preparing = new Promise<NativeSession>((resolve) => {
    resolveClient = resolve;
  });
  let acknowledgeCancel!: () => void;
  const canceling = new Promise<void>((resolve) => {
    acknowledgeCancel = resolve;
  });
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot([]);
    if (args.action === "prepareClient") return preparing;
    if (args.action === "cancelPreparation") return canceling;
    return null;
  });
  await universal();
  vi.useFakeTimers();
  await act(async () => {
    fireEvent.click(playButton());
    await vi.advanceTimersByTimeAsync(0);
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel start" }));
  await act(async () => {
    resolveClient(client("account-one", "late-client"));
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(called("start")).toBe(false);
  expect(called("focusClient")).toBe(false);
  expect(screen.queryByRole("button", { name: "Cancel countdown" })).toBeNull();
  expect(playButton()).toHaveProperty("disabled", true);
  await act(async () => acknowledgeCancel());
  expect(playButton()).toHaveProperty("disabled", false);
});

it("cancels only the original preparation once when the account changes and Macro closes", async () => {
  let finish!: (value: NativeSession) => void;
  const preparation = new Promise<NativeSession>((resolve) => {
    finish = resolve;
  });
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "prepareClient" ? preparation : original(command, args),
  );
  const { rerender, unmount } = render(
    <MacroTab accountId="account-one" accounts={accounts} />,
  );
  await screen.findByLabelText("Gathering field");
  fireEvent.click(screen.getByRole("button", { name: "Start Bee Swarm" }));
  await screen.findByRole("status", { name: "Roblox connection" });
  rerender(<MacroTab accountId="account-two" accounts={accounts} />);
  unmount();
  await act(async () => finish(client()));
  expect(
    mocks.invoke.mock.calls.filter(
      ([, args]) => args.action === "cancelPreparation",
    ),
  ).toEqual([
    [
      "macro_command",
      { action: "cancelPreparation", accountId: "account-one" },
    ],
  ]);
  expect(startActions()).toEqual(["prepareClient"]);
});

it("emergency stop cancels a pending start before it can deliver input", async () => {
  await universal();
  await beginCountdown();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  fireEvent.click(screen.getByRole("button", { name: "Emergency stop" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "emergencyStop",
  });
  expect(called("start")).toBe(false);
  expect(called("focusClient")).toBe(false);
});

it("reports a focus failure and never starts the prepared macro", async () => {
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot();
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "saveProfile") return args.profile;
    if (args.action === "saveAccountSettings") return args.program;
    if (args.action === "prepareClient") return client(args.accountId);
    if (args.action === "focusClient")
      throw new Error(
        "Allow Sentra in Accessibility to focus this Roblox window",
      );
    return null;
  });
  await universal();
  await beginCountdown();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(screen.getByRole("alert").textContent).toContain(
    "Allow Sentra in Accessibility to focus this Roblox window",
  );
  expect(startActions()).toEqual(["prepareClient", "focusClient"]);
  expect((playButton() as HTMLButtonElement).disabled).toBe(false);
});

it("ignores a focus result that arrives after emergency cancellation", async () => {
  let resolveFocus!: (value: ReturnType<typeof focusedClient>) => void;
  const focusing = new Promise<ReturnType<typeof focusedClient>>((resolve) => {
    resolveFocus = resolve;
  });
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot();
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "saveProfile") return args.profile;
    if (args.action === "saveAccountSettings") return args.program;
    if (args.action === "prepareClient") return client(args.accountId);
    if (args.action === "focusClient") return focusing;
    return null;
  });
  await universal();
  await beginCountdown();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(startActions()).toEqual(["prepareClient", "focusClient"]);
  fireEvent.click(screen.getByRole("button", { name: "Emergency stop" }));
  await act(async () => {
    resolveFocus(
      focusedClient({
        action: "focusClient",
        sessionId: "client-one",
        accountId: "account-one",
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(called("emergencyStop")).toBe(true);
  expect(called("start")).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect((playButton() as HTMLButtonElement).disabled).toBe(false);
});

it("Stop cancels a pending focus request before its late result can start the macro", async () => {
  let resolveFocus!: (value: ReturnType<typeof focusedClient>) => void;
  const focusing = new Promise<ReturnType<typeof focusedClient>>((resolve) => {
    resolveFocus = resolve;
  });
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot();
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "saveProfile") return args.profile;
    if (args.action === "saveAccountSettings") return args.program;
    if (args.action === "prepareClient") return client(args.accountId);
    if (args.action === "focusClient") return focusing;
    return null;
  });
  await universal();
  await beginCountdown();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(screen.getByText("Focusing Roblox")).toBeTruthy();
  expect(startActions()).toEqual(["prepareClient", "focusClient"]);
  const stop = screen.getByRole("button", {
    name: "Stop this macro",
  }) as HTMLButtonElement;
  expect(stop.disabled).toBe(false);
  fireEvent.click(stop);
  await act(async () => {
    resolveFocus(
      focusedClient({
        action: "focusClient",
        sessionId: "client-one",
        accountId: "account-one",
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(startActions()).toEqual(["prepareClient", "focusClient"]);
  expect(called("emergencyStop")).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Focusing Roblox")).toBeNull();
  expect((playButton() as HTMLButtonElement).disabled).toBe(false);
  expect(stop.disabled).toBe(true);
});

it("reports a client preparation failure without starting the macro", async () => {
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return snapshot([]);
    if (args.action === "prepareClient")
      throw new Error("Roblox could not connect to this account");
    return null;
  });
  await universal({ selectedAccountIds: ["account-one"] });
  fireEvent.click(playButton());
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    expect.stringContaining("Roblox could not connect to this account"),
  );
  expect(called("start")).toBe(false);
  expect(screen.queryByRole("button", { name: "Cancel countdown" })).toBeNull();
  await waitFor(() =>
    expect((playButton() as HTMLButtonElement).disabled).toBe(false),
  );
});

it("keeps a failed save editable and reports the native error", async () => {
  await universal();
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "save") throw new Error("Macro storage is unavailable");
    return args.action === "snapshot" ? snapshot() : null;
  });
  fireEvent.change(screen.getByLabelText("Macro name"), {
    target: { value: "My calibrated route" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save macro" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    expect.stringContaining("Macro storage is unavailable"),
  );
  expect((screen.getByLabelText("Macro name") as HTMLInputElement).value).toBe(
    "My calibrated route",
  );
  expect(screen.queryByText("Macro saved.")).toBeNull();
});

it("keeps simultaneous starts unavailable when input isolation is unsupported", async () => {
  const current = snapshot();
  current.runtimes = [runtime("running", "account-two", 9)];
  mocks.invoke.mockImplementation(async (_command, args) =>
    args.action === "snapshot" ? current : null,
  );
  render(
    <MacroTab
      accounts={accounts}
      selectedAccountIds={["account-one", "account-two"]}
    />,
  );
  await screen.findByLabelText("Gathering field");
  const start = screen.getByRole("button", {
    name: "Start Bee Swarm",
  }) as HTMLButtonElement;
  expect(start.disabled).toBe(true);
  fireEvent.click(start);
  expect(called("prepareClient")).toBe(false);
  expect(screen.queryByRole("button", { name: "Start All" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
  expect(
    screen.getByText("Physical keyboard and mouse isolation"),
  ).toBeTruthy();
  expect(screen.getAllByText("Not tested").length).toBeGreaterThan(0);
});

it("controls a running account without preparing or launching it again", async () => {
  const current = snapshot();
  current.runtimes = [
    runtime("running", "account-two", 9),
    runtime("running", "account-one", 7),
  ];
  mocks.invoke.mockImplementation(async (_command, args) =>
    args.action === "snapshot" ? current : null,
  );
  render(<MacroTab accounts={accounts} selectedAccountIds={["account-one"]} />);
  const pause = await readyRuntimeControl("Pause macro");
  fireEvent.click(pause);
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
      action: "pause",
      contextId: 7,
    }),
  );
  expect(startActions()).toEqual([]);
  expect(screen.getByRole("button", { name: "Stop this macro" })).toBeTruthy();
});

it("focuses a paused runtime by context before resuming without preparing its account again", async () => {
  const current = snapshot();
  current.runtimes = [runtime("paused")];
  mocks.invoke.mockImplementation(async (_command, args) => {
    if (args.action === "snapshot") return current;
    if (args.action === "getPreferences")
      return { startDelaySeconds: 3, loadTimeoutSeconds: 120, detectionFps: 2 };
    if (args.action === "focusClient") return focusedClient(args);
    return null;
  });
  render(<MacroTab accountId="account-one" accounts={accounts} />);
  const resume = await readyRuntimeControl("Resume macro");
  await beginCountdown(resume);
  expect(called("prepareClient")).toBe(false);
  expect(called("resume")).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "focusClient",
    contextId: 7,
    accountId: "account-one",
    program: undefined,
    sessionId: "client-one",
  });
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "resume",
    contextId: 7,
    accountId: "account-one",
    sessionId: "client-one",
  });
  expect(startActions()).toEqual(["focusClient", "resume"]);
});

it("requires explicit per-account game setup before Gather without blocking Tools or losing wizard progress", async () => {
  const current = snapshot();
  current.accountSettings = {};
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(current)
      : original(command, args),
  );
  render(<MacroTab accounts={accounts} accountId="account-one" />);
  await screen.findByLabelText("Gathering field");
  expect(
    screen.getByLabelText("Unbuffed move speed from BSS (studs/s)"),
  ).toHaveProperty("value", "");
  const start = screen.getByRole("button", { name: "Start Bee Swarm" });
  expect(start).toHaveProperty("disabled", true);
  expect(start.getAttribute("title")).toContain("Complete game setup");
  expect(screen.getByText("Setup required")).toBeTruthy();
  fireEvent.click(start);
  expect(startActions()).toEqual([]);
  expect(called("saveProfile")).toBe(false);
  const wizard = () =>
    within(screen.getByRole("region", { name: "Account game setup" }));
  expect(wizard().queryByLabelText("Bee count")).toBeNull();
  fireEvent.change(wizard().getByLabelText(/Unbuffed move speed/), {
    target: { value: "28.5" },
  });
  fireEvent.click(wizard().getByRole("button", { name: "Continue" }));
  fireEvent.change(wizard().getByLabelText("Bee count"), {
    target: { value: "30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Tools" }));
  expect(screen.getByRole("button", { name: "Record client" })).toHaveProperty(
    "disabled",
    false,
  );
  expect(
    screen.queryByRole("region", { name: "Account game setup" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Collect" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Game → Routing" }));
  expect(wizard().getByText("Step 2 of 6")).toBeTruthy();
  expect(wizard().getByLabelText("Bee count")).toHaveProperty("value", "30");
  expect(called("saveAccountSettings")).toBe(false);
  expect(called("saveProfile")).toBe(false);
});

it("asks legacy accounts to choose travel settings while retaining their recorded profile", async () => {
  const current = snapshot();
  current.accountSettings!["account-one"] = {
    moveSpeed: 24,
    keyDelayMs: 50,
    sprinklerSlot: null,
  };
  current.profiles["account-one"] = {
    ...defaultBssProfile(),
    routeProgramId: "saved-out",
    returnProgramId: "saved-home",
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(current)
      : original(command, args),
  );
  render(<MacroTab accounts={accounts} accountId="account-one" />);
  await screen.findByLabelText("Gathering field");
  expect(screen.getByText("Setup required")).toBeTruthy();
  expect(screen.getByLabelText(/Unbuffed move speed/)).toHaveProperty(
    "value",
    "24",
  );
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByLabelText("Bee count")).toHaveProperty("value", "");
  expect(
    screen.getByRole("button", { name: "Start Bee Swarm" }),
  ).toHaveProperty("disabled", true);
  expect(screen.getByText("Start:").textContent).toContain("Hive");
  expect(called("saveAccountSettings")).toBe(false);
});

it("derives automatic hive travel from account settings while retaining saved routes", async () => {
  const current = snapshot();
  current.capabilities.capture = true;
  current.accountSettings!["account-one"].navigation = {
    enabled: true,
    preferredHiveSlot: 4,
    beeCount: 35,
    maxResets: 3,
  };
  current.profiles["account-one"] = {
    ...defaultBssProfile(),
    routeProgramId: "saved-out",
    returnProgramId: "saved-home",
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(current)
      : original(command, args),
  );
  render(<MacroTab accounts={accounts} accountId="account-one" />);
  await screen.findByLabelText("Gathering field");
  expect(screen.getByText("Automatic hive travel")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Start Bee Swarm" }),
  ).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("button", { name: "Configure routes" }));
  expect(screen.queryByLabelText("Hive-to-field route")).toBeNull();
  expect(
    screen.getByLabelText("Conversion timeout (seconds, 0 uses 120)"),
  ).toBeTruthy();
});

it("requires screen capture before preparing automatic travel while keeping recorded macros available", async () => {
  const current = snapshot();
  current.accountSettings!["account-one"].navigation!.enabled = true;
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(current)
      : original(command, args),
  );
  render(<MacroTab accounts={accounts} accountId="account-one" />);
  await screen.findByLabelText("Gathering field");
  const start = screen.getByRole("button", { name: "Start Bee Swarm" });
  expect(start).toHaveProperty("disabled", true);
  expect(start.getAttribute("title")).toBe(
    "Allow screen capture before starting automatic travel.",
  );
  expect(screen.getByText("Screen capture required")).toBeTruthy();
  fireEvent.click(start);
  expect(startActions()).toEqual([]);
  expect(called("saveProfile")).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "Tools" }));
  fireEvent.change(screen.getByLabelText("Saved macro"), {
    target: { value: "saved-one" },
  });
  expect(playButton()).toHaveProperty("disabled", false);
  expect(screen.queryByText("Screen capture required")).toBeNull();
});

it.each([
  ["planter", true],
  ["collection", true],
  ["planter", false],
  ["collection", false],
] as const)(
  "checks enabled %s jobs before starting Gather (automatic travel: %s)",
  async (kind, automatic) => {
    const current = snapshot();
    current.capabilities.capture = true;
    current.accountSettings!["account-one"].navigation!.enabled = automatic;
    current.programs[0].accountId = "account-one";
    const job = {
      id: "recorded-job",
      name: "Recorded job",
      programId: "saved-one",
      intervalMinutes: 60,
      nextDueAt: 0,
      enabled: true,
    };
    current.profiles["account-one"] = {
      ...defaultBssProfile(),
      routeProgramId: "saved-one",
      returnProgramId: "saved-one",
      planters: kind === "planter" ? [{ ...job, field: "Sunflower" }] : [],
      collections:
        kind === "collection" ? [{ ...job, category: "dispenser" }] : [],
    };
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) =>
      args.action === "snapshot"
        ? Promise.resolve(current)
        : original(command, args),
    );
    render(<MacroTab accounts={accounts} accountId="account-one" />);
    await screen.findByLabelText("Gathering field");
    const start = screen.getByRole("button", { name: "Start Bee Swarm" });
    expect(start).toHaveProperty("disabled", false);

    if (automatic) {
      fireEvent.click(start);
      expect(screen.getByRole("alert").textContent).toContain(
        "Automatic travel cannot run recorded jobs. Disable them or use recorded travel mode.",
      );
      expect(startActions()).toEqual([]);
      expect(called("saveProfile")).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Tools" }));
      fireEvent.change(screen.getByLabelText("Saved macro"), {
        target: { value: "saved-one" },
      });
      expect(playButton()).toHaveProperty("disabled", false);
      return;
    }

    await beginCountdown(start);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(startActions()).toEqual([
      "prepareClient",
      "focusClient",
      "startBss",
    ]);
    expect(mocks.invoke).toHaveBeenCalledWith(
      "macro_command",
      expect.objectContaining({
        action: "saveProfile",
        accountId: "account-one",
        profile: expect.objectContaining({
          [kind === "planter" ? "planters" : "collections"]: [
            expect.objectContaining(job),
          ],
        }),
      }),
    );
  },
);

it.each([
  { automatic: true, missingResult: false, blocked: undefined },
  {
    automatic: true,
    missingResult: true,
    blocked: "Choose two different saved images",
  },
  {
    automatic: false,
    missingResult: false,
    blocked: "Built-in planter and collection paths need automatic travel",
  },
])(
  "preflights built-in planter paths ($automatic, missing result: $missingResult)",
  async ({ automatic, missingResult, blocked }) => {
    const current = snapshot();
    current.capabilities.capture = true;
    current.accountSettings!["account-one"].navigation!.enabled = automatic;
    const job = {
      id: "paper-clover",
      name: "Paper Planter",
      field: "Clover",
      builtin: { readyImageId: 41, resultImageId: 42 },
      programId: "",
      intervalMinutes: 120,
      nextDueAt: 0,
      enabled: true,
    };
    current.profiles["account-one"] = {
      ...defaultBssProfile(),
      planters: [job],
    };
    current.templates = (missingResult ? [41] : [41, 42]).map((id) => ({
      id,
      name: `Crop ${id}`,
      width: 60,
      height: 20,
      x: 20,
      y: 10,
      bgra: "",
    }));
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((command, args) =>
      args.action === "snapshot"
        ? Promise.resolve(current)
        : original(command, args),
    );
    render(<MacroTab accounts={accounts} accountId="account-one" />);
    await screen.findByLabelText("Gathering field");
    const start = screen.getByRole("button", { name: "Start Bee Swarm" });
    if (blocked) {
      fireEvent.click(start);
      expect(screen.getByRole("alert").textContent).toContain(blocked);
      expect(called("saveProfile")).toBe(false);
      expect(startActions()).toEqual([]);
      return;
    }
    await beginCountdown(start);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(startActions()).toEqual([
      "prepareClient",
      "focusClient",
      "startBss",
    ]);
    expect(mocks.invoke).toHaveBeenCalledWith(
      "macro_command",
      expect.objectContaining({
        action: "startBss",
        accountId: "account-one",
        profile: expect.objectContaining({ planters: [job] }),
      }),
    );
  },
);

it("does not draw a recorded Planter marker or prepare a client if another Gather card has an incompatible route", async () => {
  const current = snapshot();
  const shared = current.programs[0];
  current.programs.push(
    { ...shared, id: "roundtrip", accountId: "account-one" },
    { ...shared, id: "bad-return", loops: 2 },
  );
  const profile = {
    ...defaultBssProfile(),
    routeProgramId: shared.id,
    returnProgramId: shared.id,
  };
  const first = fieldFromProfile(profile, "one");
  current.profiles["account-one"] = {
    ...profile,
    fieldRotation: [
      first,
      { ...first, id: "two", field: "Bamboo", returnProgramId: "bad-return" },
    ],
    planters: [
      {
        id: "paper",
        name: "Paper Planter",
        field: "Clover",
        programId: "roundtrip",
        intervalMinutes: 120,
        nextDueAt: 0,
        enabled: true,
      },
    ],
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(current)
      : original(command, args),
  );
  render(<MacroTab accounts={accounts} accountId="account-one" />);
  await screen.findByLabelText("Gathering field");
  fireEvent.click(screen.getByRole("button", { name: "Start Bee Swarm" }));
  expect(screen.getByRole("alert").textContent).toContain(
    "Gather card 2 (Bamboo) needs a field-to-hive route.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Planters" }));
  expect(screen.getByText("No scheduled visits")).toBeTruthy();
  expect(screen.queryByLabelText(/^Next visit for/)).toBeNull();
  expect(called("saveProfile")).toBe(false);
  expect(startActions()).toEqual([]);
});

it("starts automatic gathering with an opted-in built-in collection", async () => {
  const current = snapshot();
  current.capabilities.capture = true;
  current.accountSettings!["account-one"].navigation!.enabled = true;
  const job = {
    id: "honey-job",
    name: "Honey Dispenser",
    builtin: "honeydis" as const,
    category: "dispenser" as const,
    programId: "",
    intervalMinutes: 60,
    nextDueAt: 0,
    enabled: true,
  };
  current.profiles["account-one"] = {
    ...defaultBssProfile(),
    collections: [job],
  };
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command, args) =>
    args.action === "snapshot"
      ? Promise.resolve(current)
      : original(command, args),
  );
  render(<MacroTab accounts={accounts} accountId="account-one" />);
  await screen.findByLabelText("Gathering field");
  await beginCountdown(screen.getByRole("button", { name: "Start Bee Swarm" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(startActions()).toEqual(["prepareClient", "focusClient", "startBss"]);
  expect(mocks.invoke).toHaveBeenCalledWith(
    "macro_command",
    expect.objectContaining({
      action: "saveProfile",
      accountId: "account-one",
      profile: expect.objectContaining({ collections: [job] }),
    }),
  );
});
