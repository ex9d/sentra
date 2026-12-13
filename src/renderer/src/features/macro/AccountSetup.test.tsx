import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AccountSetup from "./AccountSetup";
import { defaultBssProfile } from "./types";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: native.invoke }));
const navigation = {
  enabled: false,
  preferredHiveSlot: 1,
  beeCount: 25,
  maxResets: 5,
  moveMethod: "walk" as const,
  fastPineReturn: false,
  claimMethod: "preferredFirst" as const,
};
const settings = {
  moveSpeed: 24,
  keyDelayMs: 50,
  sprinklerSlot: null,
  navigation,
};
const props = () => ({
  accountId: "one",
  disabled: false,
  onCommitted: vi.fn(),
  onSaved: vi.fn(),
  onError: vi.fn(),
  onWorkingChange: vi.fn(),
});
const speed = () =>
  screen.getByLabelText(
    "Unbuffed move speed from BSS (studs/s)",
  ) as HTMLInputElement;
const beeCount = () => screen.getByLabelText("Bee count");
const next = () =>
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
const back = () =>
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Save game settings" }));
const step = (index: number) => screen.getByText(`Step ${index} of 6`);
function reachTravel(moveSpeed = "24", bees = "25", hiveSlot = "1") {
  fireEvent.change(speed(), { target: { value: moveSpeed } });
  next();
  fireEvent.change(beeCount(), { target: { value: bees } });
  next();
  fireEvent.change(screen.getByLabelText("Hive slot"), {
    target: { value: hiveSlot },
  });
  next();
}
beforeEach(() => {
  native.invoke.mockReset().mockResolvedValue(settings);
});
afterEach(cleanup);

it("keeps legacy travel on Walk and saves Cannon with dormant Fast Pine retained", async () => {
  const callbacks = props();
  const legacy = {
    ...settings,
    navigation: {
      enabled: true,
      preferredHiveSlot: 1,
      beeCount: 25,
      maxResets: 5,
    },
  };
  native.invoke.mockImplementation((_command, args) =>
    Promise.resolve(args.program),
  );
  render(<AccountSetup {...callbacks} settings={legacy} />);
  const method = screen.getByLabelText("Travel method");
  const fast = screen.getByLabelText(/^Fast Pine return/);
  expect(method).toHaveProperty("value", "walk");
  expect(fast).toHaveProperty("disabled", true);
  expect(fast).toHaveProperty("checked", false);
  fireEvent.change(method, { target: { value: "cannon" } });
  expect(fast).toHaveProperty("disabled", false);
  fireEvent.click(fast);
  fireEvent.change(method, { target: { value: "walk" } });
  expect(fast).toHaveProperty("disabled", true);
  expect(fast).toHaveProperty("checked", true);
  fireEvent.click(screen.getByRole("button", { name: "Save game settings" }));
  await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalled());
  expect(native.invoke.mock.calls[0][1].program.navigation).toMatchObject({
    moveMethod: "walk",
    fastPineReturn: true,
  });
});

it("disables travel controls for recorded mode and prevents editing a pending save", async () => {
  const callbacks = props();
  native.invoke.mockReturnValue(new Promise(() => {}));
  render(
    <AccountSetup
      {...callbacks}
      settings={{
        ...settings,
        navigation: {
          ...navigation,
          moveMethod: "cannon",
          fastPineReturn: true,
        },
      }}
    />,
  );
  const method = screen.getByLabelText("Travel method");
  const fast = screen.getByLabelText(/^Fast Pine return/);
  expect(method).toHaveProperty("disabled", true);
  expect(fast).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByLabelText("Automatic hive and field travel"));
  expect(method).toHaveProperty("disabled", false);
  expect(fast).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("button", { name: "Save game settings" }));
  expect(method.closest("fieldset")).toHaveProperty("disabled", true);
  expect(native.invoke.mock.calls[0][1].program.navigation).toMatchObject({
    moveMethod: "cannon",
    fastPineReturn: true,
  });
});

it("keeps Fast Pine dormant below 25 bees and restores it when eligible", () => {
  render(
    <AccountSetup
      {...props()}
      settings={{
        ...settings,
        navigation: {
          ...navigation,
          enabled: true,
          moveMethod: "cannon",
          fastPineReturn: true,
          beeCount: 24,
        },
      }}
    />,
  );
  const fast = screen.getByLabelText("Fast Pine return (25+ bees)");
  expect(fast).toHaveProperty("checked", true);
  expect(fast).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByLabelText("Bee count"), {
    target: { value: "25" },
  });
  expect(fast).toHaveProperty("disabled", false);
  expect(fast).toHaveProperty("checked", true);
  fireEvent.change(screen.getByLabelText("Bee count"), {
    target: { value: "24" },
  });
  expect(fast).toHaveProperty("disabled", true);
  expect(fast).toHaveProperty("checked", true);
});

it("asks one question at a time, validates numeric answers, and writes only at review", async () => {
  const user = userEvent.setup();
  const callbacks = props();
  render(
    <AccountSetup {...callbacks} suggestedProfile={defaultBssProfile()} />,
  );
  expect(speed().value).toBe("");
  expect(step(1)).toBeTruthy();
  expect(screen.queryByLabelText("Bee count")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Save game settings" }),
  ).toBeNull();
  next();
  expect(screen.getByRole("alert").textContent).toMatch(/unbuffed move speed/);
  expect(document.activeElement).toBe(speed());
  await user.type(speed(), "24{Enter}");
  expect(step(2)).toBeTruthy();
  expect(document.activeElement).toBe(beeCount());
  expect(screen.queryByLabelText(/Unbuffed move speed/)).toBeNull();
  fireEvent.change(beeCount(), { target: { value: "25.5" } });
  next();
  expect(screen.getByRole("alert").textContent).toMatch(
    /whole number from 1 to 50/,
  );
  fireEvent.change(beeCount(), { target: { value: "25" } });
  back();
  expect(speed().value).toBe("24");
  next();
  expect(beeCount()).toHaveProperty("value", "25");
  next();
  expect(step(3)).toBeTruthy();
  expect(screen.getByLabelText("Hive slot")).toHaveProperty("value", "1");
  next();
  const automatic = screen.getByRole("radio", { name: "Automatic" });
  expect(automatic).toHaveProperty("checked", true);
  expect(document.activeElement).toBe(automatic);
  fireEvent.click(screen.getByRole("radio", { name: "Recorded / manual" }));
  next();
  expect(step(5)).toBeTruthy();
  expect(screen.getByLabelText("Account sprinkler slot")).toHaveProperty(
    "value",
    "",
  );
  next();
  expect(step(6)).toBeTruthy();
  const review = screen.getByRole("heading", { name: "Review and save" });
  expect(document.activeElement).toBe(review);
  expect(screen.getByText("24 studs/s")).toBeTruthy();
  expect(screen.getByText("Recorded / manual")).toBeTruthy();
  expect(native.invoke).not.toHaveBeenCalled();
  save();
  await waitFor(() => expect(callbacks.onSaved).toHaveBeenCalledWith(settings));
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("macro_command", {
    action: "saveAccountSettings",
    accountId: "one",
    program: settings,
  });
  expect(callbacks.onCommitted).toHaveBeenCalledWith("one", settings);
  expect(callbacks.onWorkingChange.mock.calls).toEqual([[true], [false]]);
});

it("keeps pending save exclusive across account switches and commits only to its original account", async () => {
  let finish!: (value: unknown) => void;
  native.invoke.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const callbacks = props();
  const view = render(<AccountSetup {...callbacks} />);
  reachTravel();
  fireEvent.click(screen.getByRole("radio", { name: "Recorded / manual" }));
  next();
  next();
  save();
  view.rerender(<AccountSetup {...callbacks} accountId="two" />);
  expect(speed().value).toBe("");
  expect(speed().closest("fieldset")).toHaveProperty("disabled", true);
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  await act(async () => finish(settings));
  expect(callbacks.onCommitted).toHaveBeenCalledExactlyOnceWith(
    "one",
    settings,
  );
  expect(callbacks.onSaved).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
  expect(speed().value).toBe("");
});

it("resumes each account at its own question with its own answers", () => {
  const callbacks = props();
  const view = render(<AccountSetup {...callbacks} />);
  reachTravel("31.5", "32", "5");
  fireEvent.click(screen.getByRole("radio", { name: "Recorded / manual" }));
  next();
  fireEvent.change(screen.getByLabelText("Account sprinkler slot"), {
    target: { value: "7" },
  });
  next();
  expect(step(6)).toBeTruthy();
  view.rerender(<AccountSetup {...callbacks} accountId="two" />);
  expect(step(1)).toBeTruthy();
  expect(speed().value).toBe("");
  fireEvent.change(speed(), { target: { value: "28" } });
  next();
  expect(beeCount()).toHaveProperty("value", "");
  view.rerender(<AccountSetup {...callbacks} />);
  expect(step(6)).toBeTruthy();
  expect(screen.getByText("31.5 studs/s")).toBeTruthy();
  expect(screen.getByText("Hotbar slot 7")).toBeTruthy();
  back();
  back();
  expect(
    screen.getByRole("radio", { name: "Recorded / manual", checked: true }),
  ).toBeTruthy();
  view.rerender(<AccountSetup {...callbacks} accountId="two" />);
  expect(step(2)).toBeTruthy();
  back();
  expect(speed().value).toBe("28");
  expect(native.invoke).not.toHaveBeenCalled();
});

it("retains edited settings through profile refresh and ignores native replies after unmount", async () => {
  let finish!: (value: unknown) => void;
  native.invoke.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const callbacks = props();
  const view = render(
    <AccountSetup
      {...callbacks}
      settings={settings}
      suggestedProfile={defaultBssProfile()}
    />,
  );
  fireEvent.change(speed(), { target: { value: "30" } });
  view.rerender(
    <AccountSetup
      {...callbacks}
      settings={{ ...settings }}
      suggestedProfile={{ ...defaultBssProfile(), rows: 7 }}
    />,
  );
  expect(speed().value).toBe("30");
  fireEvent.click(screen.getByRole("button", { name: "Save game settings" }));
  view.unmount();
  await act(async () => finish({ ...settings, moveSpeed: 30 }));
  expect(callbacks.onCommitted).not.toHaveBeenCalled();
  expect(callbacks.onSaved).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("keeps unsaved Movement and Routing edits scoped to each account", () => {
  const callbacks = props();
  const other = { ...settings, moveSpeed: 28 };
  const view = render(<AccountSetup {...callbacks} settings={settings} />);
  fireEvent.change(speed(), { target: { value: "30" } });
  fireEvent.click(screen.getByLabelText("Automatic hive and field travel"));
  view.rerender(
    <AccountSetup {...callbacks} accountId="two" settings={other} />,
  );
  expect(speed().value).toBe("28");
  expect(
    screen.getByLabelText("Automatic hive and field travel"),
  ).toHaveProperty("checked", false);
  fireEvent.change(speed(), { target: { value: "35" } });
  view.rerender(<AccountSetup {...callbacks} settings={settings} />);
  expect(speed().value).toBe("30");
  expect(
    screen.getByLabelText("Automatic hive and field travel"),
  ).toHaveProperty("checked", true);
  expect(native.invoke).not.toHaveBeenCalled();
});

it("validates advanced values before native persistence", async () => {
  const callbacks = props();
  render(<AccountSetup {...callbacks} settings={settings} />);
  fireEvent.change(screen.getByLabelText("Account key delay (ms)"), {
    target: { value: "501" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save game settings" }));
  expect(callbacks.onError).toHaveBeenCalled();
  expect(native.invoke).not.toHaveBeenCalled();
});

it("keeps edited fields over a newer saved account setup and discards back to that setup", () => {
  const callbacks = props();
  const view = render(<AccountSetup {...callbacks} settings={settings} />);
  const delay = screen.getByLabelText("Account key delay (ms)");
  fireEvent.change(speed(), { target: { value: "30" } });
  view.rerender(
    <AccountSetup
      {...callbacks}
      settings={{ ...settings, moveSpeed: 26, keyDelayMs: 70 }}
    />,
  );
  expect(speed().value).toBe("30");
  expect(delay).toHaveProperty("value", "70");
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(speed().value).toBe("26");
  expect(delay).toHaveProperty("value", "70");
  expect(native.invoke).not.toHaveBeenCalled();
});

it("suggests known legacy calibration without silently completing setup", () => {
  render(
    <AccountSetup
      {...props()}
      suggestedProfile={{
        ...defaultBssProfile(),
        movement: { speedStudsPerSecond: 28, keyDelayMs: 70, legStuds: 9 },
        sprinklerSlot: 3,
      }}
    />,
  );
  expect(speed().value).toBe("28");
  next();
  fireEvent.change(beeCount(), { target: { value: "25" } });
  next();
  next();
  next();
  expect(screen.getByLabelText("Account sprinkler slot")).toHaveProperty(
    "value",
    "3",
  );
  next();
  fireEvent.click(
    screen.getByText("Optional settings", { selector: "summary" }),
  );
  expect(screen.getByLabelText("Account key delay (ms)")).toHaveProperty(
    "value",
    "70",
  );
  expect(native.invoke).not.toHaveBeenCalled();
  expect(screen.getByText("Setup required before Start.")).toBeTruthy();
});

it("keeps the review on a failed save and retries with the chosen hive and optional settings", async () => {
  const callbacks = props();
  const automatic = {
    ...settings,
    navigation: {
      ...navigation,
      enabled: true,
      preferredHiveSlot: 6,
      beeCount: 35,
      maxResets: 2,
    },
  };
  const failure = new Error("Fixture save failure");
  native.invoke.mockRejectedValueOnce(failure).mockResolvedValue(automatic);
  render(<AccountSetup {...callbacks} />);
  reachTravel("24", "35", "6");
  next();
  next();
  fireEvent.click(
    screen.getByText("Optional settings", { selector: "summary" }),
  );
  fireEvent.change(screen.getByLabelText("Recovery attempts"), {
    target: { value: "2" },
  });
  expect(native.invoke).not.toHaveBeenCalled();
  save();
  await waitFor(() => expect(callbacks.onError).toHaveBeenCalledWith(failure));
  expect(callbacks.onCommitted).not.toHaveBeenCalled();
  expect(step(6)).toBeTruthy();
  expect(screen.getByText("Hive 6")).toBeTruthy();
  expect(screen.getByLabelText("Recovery attempts")).toHaveProperty(
    "value",
    "2",
  );
  save();
  await waitFor(() =>
    expect(callbacks.onSaved).toHaveBeenCalledWith(automatic),
  );
  expect(native.invoke).toHaveBeenCalledWith("macro_command", {
    action: "saveAccountSettings",
    accountId: "one",
    program: automatic,
  });
});
