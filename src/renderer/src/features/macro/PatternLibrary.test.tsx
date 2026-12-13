import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PatternLibrary from "./PatternLibrary";
import { defaultBssProfile } from "./types";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: mocks.invoke }));
afterEach(cleanup);
const source = {
  id: "corner.lua",
  name: "Corner",
  source: "SetName('Corner') Sleep(1000)",
};
const compiled = {
  name: "Corner",
  durationMs: 1000,
  interrupted: false,
  metadata: { width: 6, length: 6, repetitions: 4, alignment: 15 },
  warnings: [],
};
beforeEach(() => {
  mocks.invoke
    .mockReset()
    .mockImplementation(async (_command, args) =>
      args.action === "patternSources"
        ? { patterns: [source], issues: [] }
        : compiled,
    );
});

it("compiles declared defaults then verifies the exact saved settings without changing legacy timing", async () => {
  const onChange = vi.fn();
  const profile = defaultBssProfile();
  render(<PatternLibrary profile={profile} onChange={onChange} />);
  await screen.findByRole("option", { name: "Corner" });
  fireEvent.click(screen.getByRole("button", { name: "Use pattern" }));
  await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
  const previews = mocks.invoke.mock.calls.filter(
    ([, args]) => args.action === "previewPattern",
  );
  expect(previews).toHaveLength(2);
  expect(previews[0][1].program.settings).toMatchObject({
    width: null,
    interruptAfterMs: profile.gatherSeconds * 1000,
  });
  expect(previews[1][1].program.settings).toMatchObject({
    width: 6,
    length: 6,
    repetitions: 4,
    alignment: 15,
  });
  expect(onChange.mock.calls[0][0]).toMatchObject({
    pattern: "script",
    scriptPattern: { name: "Corner", source: source.source },
    patternWidth: 6,
    patternRotation: 0,
    patternInvert: false,
    gatherSeconds: profile.gatherSeconds,
  });
  expect(onChange.mock.calls[0][0].movement).toBeUndefined();
  expect(mocks.invoke.mock.calls.map(([, args]) => args.action)).toEqual([
    "patternSources",
    "previewPattern",
    "previewPattern",
  ]);
});

it("preserves the configured Interrupt deadline and rejects excessive cleanup", async () => {
  mocks.invoke.mockImplementation(async (_command, args) =>
    args.action === "patternSources"
      ? { patterns: [source], issues: [] }
      : { ...compiled, interrupted: true, durationMs: 17000 },
  );
  const onChange = vi.fn();
  render(
    <PatternLibrary
      profile={{ ...defaultBssProfile(), gatherSeconds: 1 }}
      onChange={onChange}
    />,
  );
  await screen.findByRole("option", { name: "Corner" });
  fireEvent.click(screen.getByRole("button", { name: "Use pattern" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    expect.stringContaining("15 seconds"),
  );
  expect(onChange).not.toHaveBeenCalled();
});

it("drops a pending result when account profile or availability changes", async () => {
  let finish!: (value: typeof compiled) => void;
  mocks.invoke.mockImplementation(async (_command, args) =>
    args.action === "patternSources"
      ? { patterns: [source], issues: [] }
      : new Promise((resolve) => {
          finish = resolve;
        }),
  );
  const onChange = vi.fn();
  const profile = defaultBssProfile();
  const view = render(<PatternLibrary profile={profile} onChange={onChange} />);
  await screen.findByRole("option", { name: "Corner" });
  fireEvent.click(screen.getByRole("button", { name: "Use pattern" }));
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  view.rerender(
    <PatternLibrary
      profile={{ ...profile, field: "Clover" }}
      onChange={onChange}
      disabled
    />,
  );
  await act(async () => finish(compiled));
  expect(onChange).not.toHaveBeenCalled();
});

it("applies declared script field defaults when With defaults is clicked", async () => {
  const sourceWithDefaults = {
    ...source,
    defaults: {
      field: "Pine Tree",
      seconds: 600,
      backpackPercent: 95,
      yaw: 2,
    },
  };
  mocks.invoke.mockImplementation(async (_command, args) =>
    args.action === "patternSources"
      ? { patterns: [sourceWithDefaults], issues: [] }
      : compiled,
  );
  const onChange = vi.fn();
  render(<PatternLibrary profile={defaultBssProfile()} onChange={onChange} />);
  await screen.findByRole("option", { name: "Corner" });
  fireEvent.click(screen.getByRole("button", { name: "With defaults" }));
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(onChange.mock.calls[0][0]).toMatchObject({
    pattern: "script",
    field: "Pine Tree",
    gatherSeconds: 600,
    backpackThreshold: 0.95,
    scriptStartYaw: 2,
  });
  const previews = mocks.invoke.mock.calls.filter(
    ([, args]) => args.action === "previewPattern",
  );
  expect(previews[0][1].program.settings).toMatchObject({
    width: null,
    interruptAfterMs: 600_000,
    startYaw: 2,
  });
  expect(previews[1][1].program.settings).toMatchObject({
    interruptAfterMs: 600_000,
    startYaw: 2,
  });
});

const kettleDefaults = { field: "pinetree", seconds: 600, shiftLock: true };
const kettle = {
  id: "kettle.lua",
  name: "Kettle",
  source: `--[[ @Settings ${JSON.stringify(kettleDefaults)} ]]\nSetName('Kettle') Sleep(1000)`,
  defaults: kettleDefaults,
};

it.each([
  [true, "Use pattern", false, false, "Turn on Shift Lock for this field"],
  [true, "Use pattern", true, true, "Selected Kettle."],
  [true, "With defaults", false, true, "Shift Lock enabled for this field"],
  [false, "Use pattern", false, false, "requires Automatic travel"],
  [false, "With defaults", false, false, "requires Automatic travel"],
] as const)(
  "applies Kettle's Shift Lock only as an explicit Automatic travel default (%s, %s, was %s)",
  async (automaticNavigation, button, optedIn, gatherShiftLock, notice) => {
    mocks.invoke.mockImplementation(async (_command, args) =>
      args.action === "patternSources"
        ? { patterns: [kettle], issues: [] }
        : {
            ...compiled,
            name: "Kettle",
            metadata: { ...compiled.metadata, commentSettings: kettleDefaults },
          },
    );
    const onChange = vi.fn();
    render(
      <PatternLibrary
        profile={{
          ...defaultBssProfile(),
          automaticNavigation,
          gatherShiftLock: optedIn,
        }}
        onChange={onChange}
      />,
    );
    await screen.findByRole("option", { name: "Kettle" });
    fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
    expect(onChange.mock.calls[0][0]).toMatchObject({
      automaticNavigation,
      gatherShiftLock,
      gatherSeconds:
        button === "With defaults" ? 600 : defaultBssProfile().gatherSeconds,
      scriptPattern: { name: "Kettle", source: kettle.source },
    });
    expect(screen.getByRole("status").textContent).toContain(notice);
  },
);
