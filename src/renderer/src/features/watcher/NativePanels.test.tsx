import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountFixture } from "@renderer/tests/fixtures";
import { PerformancePanel, ServerHistoryPanel } from "./NativePanels";
import { platform } from "@renderer/api/platform";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), copy: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: mocks.invoke }));
vi.mock("@renderer/hooks/queries", () => ({
  useAccountsManager: () => ({ accounts }),
}));
let accounts = [
  accountFixture(),
  accountFixture({
    id: "two",
    username: "SecondAccount",
    displayName: "Second account",
  }),
];
const firstVisit = {
  id: "first",
  accountId: "one",
  placeId: 456,
  jobId: "12345678-1234-1234-1234-123456789abc",
  visitedAt: 1000,
};
const secondVisit = {
  ...firstVisit,
  id: "second",
  accountId: "two",
  placeId: 789,
  jobId: "22345678-1234-1234-1234-123456789abc",
  visitedAt: 2000,
};
let visits = [firstVisit, secondVisit];
const source = (fpsCap = 60) =>
  JSON.stringify({
    format: "sentra-performance",
    version: 1,
    settings: { fpsCap },
  });
const preview = (fpsCap = 60) => ({
  source: "sentra-performance",
  settings: { fpsCap },
  ignoredFields: [],
});
const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);

beforeEach(() => {
  vi.spyOn(platform, "isWindows", "get").mockReturnValue(true);
  accounts = [
    accountFixture(),
    accountFixture({
      id: "two",
      username: "SecondAccount",
      displayName: "Second account",
    }),
  ];
  visits = [firstVisit, secondVisit];
  mocks.copy.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: mocks.copy },
  });
  mocks.invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "config_read") return visits;
    if (command === "performance_parse")
      return { ...preview(), settings: JSON.parse(args.text).settings };
    return undefined;
  });
});
afterEach(() => {
  cleanup();
  if (clipboardDescriptor)
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});
function mount(panel: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>{panel}</QueryClientProvider>,
  );
  return { ...view, client };
}

it("shows loading before an empty history and refreshes it explicitly", async () => {
  let finish!: (value: typeof visits) => void;
  mocks.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  mount(<ServerHistoryPanel />);
  expect(screen.getByText("Loading server history…")).toBeTruthy();
  expect(screen.queryByText(/Your confirmed server visits/)).toBeNull();
  await act(async () => finish([]));
  await screen.findByText(/Your confirmed server visits/);
  fireEvent.click(screen.getByRole("button", { name: "Refresh history" }));
  await screen.findByText("Place 789 · SecondAccount");
  expect(screen.queryByText(/Your confirmed server visits/)).toBeNull();
});

it("distinguishes a failed history load from an empty history and permits retry", async () => {
  mocks.invoke.mockRejectedValueOnce(
    new Error("Temporary history read failure"),
  );
  mount(<ServerHistoryPanel />);
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Could not load server history: Temporary history read failure",
  );
  expect(screen.queryByText(/Your confirmed server visits/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh history" }));
  await screen.findByText("Place 456 · FixtureAccount");
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("searches exact server IDs and filters by account including removed accounts", async () => {
  visits.push({
    ...firstVisit,
    id: "removed",
    accountId: "removed",
    placeId: 999,
  });
  mount(<ServerHistoryPanel />);
  await screen.findByText("Place 456 · FixtureAccount");
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search server history" }),
    { target: { value: secondVisit.jobId } },
  );
  expect(screen.getByText("1 of 3 visits · newest first")).toBeTruthy();
  expect(screen.queryByText("Place 456 · FixtureAccount")).toBeNull();
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search server history" }),
    { target: { value: "" } },
  );
  fireEvent.change(
    screen.getByRole("combobox", { name: "Filter history by account" }),
    { target: { value: "removed" } },
  );
  expect(screen.getByText("Place 999 · Removed account")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Rejoin" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(
    screen.getByRole("combobox", { name: "Filter history by account" }),
    { target: { value: "two" } },
  );
  expect(screen.getByText("Place 789 · SecondAccount")).toBeTruthy();
  expect(screen.queryByText("Place 999 · Removed account")).toBeNull();
});

it("copies an exact join link and reports clipboard rejection without a success message", async () => {
  visits = [firstVisit];
  mount(<ServerHistoryPanel />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Copy join link" }),
  );
  await screen.findByText("Exact server join link copied.");
  expect(mocks.copy).toHaveBeenCalledWith(
    "https://www.roblox.com/games/start?placeId=456&gameInstanceId=12345678-1234-1234-1234-123456789abc",
  );
  mocks.copy.mockRejectedValueOnce(new Error("denied"));
  fireEvent.click(screen.getByRole("button", { name: "Copy join link" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Could not copy the join link to the clipboard. Try again.",
  );
  expect(screen.queryByText("Exact server join link copied.")).toBeNull();
});

it("redacts history details, account options, and native failures in privacy mode", async () => {
  visits = [firstVisit];
  mocks.invoke.mockImplementation(async (command) => {
    if (command === "config_read") return visits;
    throw new Error(
      "FixtureAccount cannot join 12345678-1234-1234-1234-123456789abc",
    );
  });
  mount(<ServerHistoryPanel privacyMode />);
  await screen.findByText("Game hidden · Account");
  expect(document.body.textContent).not.toContain("FixtureAccount");
  expect(document.body.textContent).not.toContain(firstVisit.jobId);
  expect(
    (
      screen.getByRole("button", {
        name: "Copy join link",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole("textbox", {
        name: "Search server history",
      }) as HTMLInputElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Rejoin" }));
  await screen.findByRole("alert");
  expect(document.body.textContent).not.toContain("FixtureAccount");
  expect(document.body.textContent).not.toContain(firstVisit.jobId);
  expect(mocks.copy).not.toHaveBeenCalled();
});

it("deduplicates rapid rejoin clicks and launches the saved exact target", async () => {
  visits = [firstVisit];
  let finish!: () => void;
  mocks.invoke.mockImplementation(async (command) => {
    if (command === "config_read") return visits;
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  mount(<ServerHistoryPanel />);
  const button = await screen.findByRole("button", { name: "Rejoin" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_launch"),
  ).toHaveLength(1);
  expect(mocks.invoke).toHaveBeenCalledWith("roblox_launch", {
    request: {
      accountId: "one",
      target: { kind: "server", placeId: 456, jobId: firstVisit.jobId },
    },
  });
  await act(async () => finish());
  await screen.findByText(
    "Client launched for the selected server. Roblox will confirm access.",
  );
});

it("skips malformed history rows visibly while preserving valid visits", async () => {
  mocks.invoke.mockResolvedValue([
    firstVisit,
    { id: "bad", jobId: "malformed" },
  ]);
  mount(<ServerHistoryPanel />);
  await screen.findByText("1 invalid history entry was skipped.");
  expect(screen.getByText("Place 456 · FixtureAccount")).toBeTruthy();
});

it("previews quick profiles without saving until the user applies them", async () => {
  mount(<PerformancePanel />);
  fireEvent.click(screen.getByRole("button", { name: "Low usage" }));
  await screen.findByText("30 FPS");
  expect(screen.getByText("Reduced")).toBeTruthy();
  expect(
    mocks.invoke.mock.calls.some(
      ([command]) => command === "performance_apply",
    ),
  ).toBe(false);
  fireEvent.click(
    screen.getByRole("button", { name: "Apply supported settings" }),
  );
  await screen.findByText(/Supported settings saved/);
  expect(mocks.invoke).toHaveBeenCalledWith("performance_apply", {
    profile: { fpsCapEnabled: true, fpsCap: 30, lowGraphics: true },
  });
});

it("does not present Windows client preferences as applied on macOS", async () => {
  vi.spyOn(platform, "isWindows", "get").mockReturnValue(false);
  mount(<PerformancePanel />);
  fireEvent.change(screen.getByRole("textbox", { name: "Profile JSON" }), {
    target: {
      value: JSON.stringify({
        format: "sentra-performance",
        version: 1,
        settings: { fpsCap: 60, lowGraphics: true, autoRestart: true },
      }),
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
  await screen.findByText(/Windows only, not applied here/);
  expect(screen.queryByText("60 FPS")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Apply supported settings" }),
  );
  await screen.findByText(/Supported restart settings saved/);
  expect(mocks.invoke).toHaveBeenCalledWith("performance_apply", {
    profile: { autoRestart: true },
  });
});

it("ignores an outdated preview after the user edits the source during parsing", async () => {
  let finish!: (value: ReturnType<typeof preview>) => void;
  mocks.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  mount(<PerformancePanel />);
  const editor = screen.getByRole("textbox", { name: "Profile JSON" });
  fireEvent.change(editor, { target: { value: source(60) } });
  fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("performance_parse", {
      text: source(60),
    }),
  );
  fireEvent.change(editor, { target: { value: source(90) } });
  await act(async () => finish(preview(60)));
  expect((editor as HTMLTextAreaElement).value).toBe(source(90));
  expect(
    screen.queryByRole("button", { name: "Apply supported settings" }),
  ).toBeNull();
});

it("does not overwrite edited JSON when an earlier file read completes", async () => {
  let finish!: (text: string) => void;
  const file = new File([source(60)], "old-profile.json", {
    type: "application/json",
  });
  Object.defineProperty(file, "text", {
    value: () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  });
  mount(<PerformancePanel />);
  fireEvent.change(screen.getByLabelText("Choose JSON profile"), {
    target: { files: [file] },
  });
  const editor = screen.getByRole("textbox", { name: "Profile JSON" });
  fireEvent.change(editor, { target: { value: source(144) } });
  await act(async () => finish(source(60)));
  expect((editor as HTMLTextAreaElement).value).toBe(source(144));
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "Apply supported settings" }),
  ).toBeNull();
});

it("does not surface a parse failure for JSON the user has already replaced", async () => {
  let reject!: (error: Error) => void;
  mocks.invoke.mockImplementation(
    () =>
      new Promise((_resolve, rejectOperation) => {
        reject = rejectOperation;
      }),
  );
  mount(<PerformancePanel />);
  fireEvent.change(screen.getByRole("textbox", { name: "Profile JSON" }), {
    target: { value: source(60) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalled());
  fireEvent.change(screen.getByRole("textbox", { name: "Profile JSON" }), {
    target: { value: source(144) },
  });
  await act(async () => reject(new Error("Old JSON was invalid")));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("deduplicates apply requests and keeps the applied preview fixed while saving", async () => {
  let finish!: () => void;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "performance_parse")
      return { ...preview(), settings: JSON.parse(args.text).settings };
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  mount(<PerformancePanel />);
  fireEvent.click(screen.getByRole("button", { name: "Balanced" }));
  const apply = await screen.findByRole("button", {
    name: "Apply supported settings",
  });
  fireEvent.click(apply);
  fireEvent.click(apply);
  expect(
    (
      screen.getByRole("textbox", {
        name: "Profile JSON",
      }) as HTMLTextAreaElement
    ).disabled,
  ).toBe(true);
  expect(
    mocks.invoke.mock.calls.filter(
      ([command]) => command === "performance_apply",
    ),
  ).toHaveLength(1);
  await act(async () => finish());
  await screen.findByText(/Supported settings saved/);
});

it("checks the native 64 KiB limit using bytes before parsing files or pasted JSON", async () => {
  mount(<PerformancePanel />);
  fireEvent.change(screen.getByRole("textbox", { name: "Profile JSON" }), {
    target: { value: "💠".repeat(20_000) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
  await screen.findByText("Profiles must be smaller than 64 KiB.");
  const file = new File(["a".repeat(65_537)], "large-profile.json");
  const readText = vi.fn();
  Object.defineProperty(file, "text", { value: readText });
  fireEvent.change(screen.getByLabelText("Choose JSON profile"), {
    target: { files: [file] },
  });
  await screen.findByText("Profiles must be smaller than 64 KiB.");
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(readText).not.toHaveBeenCalled();
});

it("does not offer applying empty profiles or display null settings", async () => {
  mocks.invoke.mockResolvedValue({
    ...preview(),
    settings: { fpsCap: null, lowGraphics: null },
  });
  mount(<PerformancePanel />);
  fireEvent.change(screen.getByRole("textbox", { name: "Profile JSON" }), {
    target: { value: source() },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
  await screen.findByText("This profile has no supported setting changes.");
  expect(
    (
      screen.getByRole("button", {
        name: "Apply supported settings",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(screen.queryByText("null")).toBeNull();
});

it("does not open an export dialog after the panel unmounts", async () => {
  let finish!: (text: string) => void;
  mocks.invoke.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const view = mount(<PerformancePanel />);
  fireEvent.click(
    screen.getByRole("button", { name: "Export current profile" }),
  );
  view.unmount();
  await act(async () => finish(source()));
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).toHaveBeenCalledWith("performance_export", {});
});
