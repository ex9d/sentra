import { useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import BssSettings from "./BssSettings";
import PlanterTracks from "./PlanterTracks";
import { fieldFromProfile } from "./gatherFieldSettings";
import {
  BSS_FIELDS,
  defaultBssProfile,
  type BssProfile,
  type ImageTemplate,
  type MacroProgram,
  type PlanterSchedule,
} from "./types";
import { newPlanterTrack } from "./planterSettings";
afterEach(cleanup);

it("offers illustrated planter types and custom names without changing how the visit runs", () => {
  const schedule = {
    ...newPlanterTrack("Clover", 0),
    name: "paper",
    builtin: { readyImageId: 1, resultImageId: 2 },
    nextDueAt: Date.parse("2026-12-09T10:30:00Z"),
    rotation: { lane: 1, startMinute: 495, durationMinutes: 135 } as const,
  };
  const onChange = vi.fn();
  function Editor() {
    const [planters, setPlanters] = useState<PlanterSchedule[]>([schedule]);
    return (
      <PlanterTracks
        profile={{
          ...defaultBssProfile(),
          planters,
          automaticNavigation: true,
        }}
        accountId="account"
        programs={[]}
        templates={[]}
        onChange={(updated) => {
          onChange(updated);
          setPlanters(updated);
        }}
      />
    );
  }
  const { container } = render(<Editor />);
  const chooser = screen.getByRole("button", { name: "Choose planter type" });
  fireEvent.click(chooser);
  const types = within(screen.getByRole("group", { name: "Planter types" }));
  const choices = types.getAllByRole("button");
  expect(choices).toHaveLength(13);
  const icons = choices.map((button) => button.querySelector("svg"));
  expect(
    icons.every((icon) => icon?.getAttribute("aria-hidden") === "true"),
  ).toBe(true);
  expect(
    new Set(icons.map((icon) => icon?.lastElementChild?.getAttribute("d")))
      .size,
  ).toBe(13);
  expect(types.getByRole("button", { name: "Paper Planter" })).toHaveProperty(
    "ariaPressed",
    "true",
  );
  fireEvent.click(types.getByRole("button", { name: "Petal Planter" }));
  expect(document.activeElement).toBe(chooser);
  expect(screen.queryByRole("group", { name: "Planter types" })).toBeNull();
  expect(onChange).toHaveBeenLastCalledWith([
    { ...schedule, name: "Petal Planter" },
  ]);
  const name = screen.getByRole("textbox", { name: "Planter name" });
  expect(name).toHaveProperty("value", "Petal Planter");
  expect(container.querySelector('[data-planter-icon="petal"]')).toBeTruthy();
  fireEvent.change(name, { target: { value: "Petal care on Clover" } });
  expect(container.querySelector('[data-planter-icon="custom"]')).toBeTruthy();
  expect(onChange).toHaveBeenLastCalledWith([
    { ...schedule, name: "Petal care on Clover" },
  ]);
});

it("offers planter routes only when they belong to the account and release all inputs", () => {
  const route: MacroProgram = {
    version: 2,
    id: "safe",
    name: "Safe",
    accountId: "account",
    loops: 1,
    speed: 1,
    actions: [
      { kind: "keyDown", key: 26 },
      { kind: "keyUp", key: 26 },
    ],
  };
  const profile = {
    ...defaultBssProfile(),
    planters: [
      {
        id: "slot",
        name: "Paper",
        field: "Clover",
        programId: "safe",
        enabled: false,
        intervalMinutes: 120,
        nextDueAt: 0,
      },
    ],
  };
  render(
    <BssSettings
      profile={profile}
      accountId="account"
      onChange={vi.fn()}
      templates={[]}
      disabled={false}
      section="planters"
      programs={[
        route,
        { ...route, id: "other", name: "Other account", accountId: "other" },
        { ...route, id: "global", name: "Unassigned", accountId: undefined },
        { ...route, id: "repeat", name: "Repeating", loops: 2 },
        { ...route, id: "fast", name: "Fast", speed: 2 },
        {
          ...route,
          id: "held",
          name: "Held key",
          actions: [{ kind: "keyDown", key: 26 }],
        },
      ]}
    />,
  );
  expect(
    Array.from(
      (screen.getByLabelText("Recorded planter routine") as HTMLSelectElement)
        .options,
    ).map(({ text }) => text),
  ).toEqual(["Choose routine", "Safe"]);
});

it("checks every recorded Gather card before enabling a planter, without rewriting existing visits", () => {
  const own: MacroProgram = {
    version: 2,
    id: "trip",
    name: "Hive round trip",
    accountId: "account",
    speed: 1,
    loops: 1,
    actions: [{ kind: "wait", durationMs: 100 }],
  };
  const base = {
    ...defaultBssProfile(),
    routeProgramId: "outbound",
    returnProgramId: "returning",
  };
  const first = fieldFromProfile(base, "one");
  const second = { ...first, id: "two", field: "Bamboo" };
  const bad = { ...second, returnProgramId: "double-return" };
  const job = {
    ...newPlanterTrack("Clover", 0),
    builtin: undefined,
    programId: own.id,
    nextDueAt: 1500,
  };
  const onChange = vi.fn();
  const onTravelSettings = vi.fn();
  const editor = (planter: PlanterSchedule, profile: BssProfile) => (
    <BssSettings
      profile={{ ...profile, planters: [planter] }}
      accountId="account"
      programs={[
        own,
        { ...own, id: "outbound", accountId: undefined },
        { ...own, id: "returning", accountId: undefined },
        { ...own, id: "double-return", loops: 2 },
      ]}
      templates={[]}
      onChange={onChange}
      onTravelSettings={onTravelSettings}
      disabled={false}
      section="planters"
    />
  );
  const incomplete = { ...base, fieldRotation: [first, bad] };
  const { rerender } = render(editor(job, incomplete));
  const enabled = screen.getByRole("checkbox", { name: "Enabled" });
  expect(enabled).toHaveProperty("disabled", true);
  expect(
    screen.getByText(/Gather card 2 \(Bamboo\) needs a field-to-hive route/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open Game → Routing" }));
  expect(onTravelSettings).toHaveBeenCalledExactlyOnceWith("two");
  expect(onChange).not.toHaveBeenCalled();

  rerender(editor({ ...job, enabled: true }, incomplete));
  expect(enabled).toHaveProperty("disabled", false);
  expect(screen.getByLabelText("Recorded planter routine")).toHaveProperty(
    "value",
    own.id,
  );
  fireEvent.click(enabled);
  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    ...incomplete,
    planters: [job],
  });

  rerender(editor(job, { ...base, fieldRotation: [first, second] }));
  expect(enabled).toHaveProperty("disabled", false);
  expect(screen.getByText("Ready to enable")).toBeTruthy();
});

it("offers all built-in field paths without recordings and requires two usable images before enabling", () => {
  const makeImage = (id: number, name: string, width = 44): ImageTemplate => ({
    id,
    name,
    width,
    height: 15,
    x: 2,
    y: 2,
    bgra: "",
  });
  const templates = [
    makeImage(1, "Harvest label"),
    makeImage(2, "Success indicator"),
    makeImage(3, "Too narrow", 20),
  ];
  const onCapture = vi.fn();
  const onTravelSettings = vi.fn();
  const track = newPlanterTrack("Clover", 0);
  function Editor() {
    const [profile, setProfile] = useState<BssProfile>({
      ...defaultBssProfile(),
      automaticNavigation: true,
      planters: [track],
    });
    return (
      <BssSettings
        profile={profile}
        onChange={setProfile}
        accountId="account"
        templates={templates}
        programs={[]}
        disabled={false}
        section="planters"
        onCapture={onCapture}
        onTravelSettings={onTravelSettings}
      />
    );
  }
  render(<Editor />);
  const field = screen.getByLabelText<HTMLSelectElement>("Planter field");
  expect(Array.from(field.options, ({ value }) => value)).toEqual([
    ...BSS_FIELDS,
  ]);
  fireEvent.change(field, { target: { value: "Pepper" } });
  expect(screen.getByText("Default field route")).toBeTruthy();
  expect(screen.getByText("Hive → Pepper → reset to owned hive")).toBeTruthy();
  expect(screen.getByText("Harvest (E)", { selector: "strong" })).toBeTruthy();
  expect(screen.queryByLabelText("Planter path")).toBeNull();
  const custom = screen.getByText("Custom routines (optional)", {
    selector: "summary",
  });
  expect(custom.closest("details")).toHaveProperty("open", false);
  const enabled = screen.getByRole("checkbox", { name: "Enabled" });
  expect(enabled).toHaveProperty("disabled", true);
  expect(screen.getByText("Needs setup")).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Too narrow" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Ready image"), {
    target: { value: "1" },
  });
  const result = screen.getByLabelText("Result image");
  expect(
    within(result).queryByRole("option", { name: "Harvest label" }),
  ).toBeNull();
  expect(enabled).toHaveProperty("disabled", true);
  fireEvent.change(result, { target: { value: "2" } });
  expect(enabled).toHaveProperty("disabled", false);
  expect(screen.getByText("Ready to enable")).toBeTruthy();
  expect(screen.getByText("Growth: unknown")).toBeTruthy();
  expect(screen.getByText(/won’t click confirmation dialogs/)).toBeTruthy();
  fireEvent.click(enabled);
  fireEvent.click(screen.getByRole("button", { name: "Capture images" }));
  expect(onCapture).toHaveBeenCalledTimes(1);
  fireEvent.change(field, { target: { value: "Bamboo" } });
  expect(screen.getByLabelText("Ready image")).toHaveProperty("value", "");
  expect(result).toHaveProperty("value", "");
  expect(enabled).toHaveProperty("checked", false);
  expect(enabled).toHaveProperty("disabled", true);
  fireEvent.click(custom);
  expect(enabled).toHaveProperty("checked", false);
  fireEvent.click(
    screen.getByRole("button", { name: "Use a recorded round trip" }),
  );
  expect(screen.getByLabelText("Recorded planter routine")).toBeTruthy();
  expect(screen.queryByLabelText("Ready image")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Game → Routing" }));
  expect(onTravelSettings).toHaveBeenCalledTimes(1);
  fireEvent.click(
    screen.getByRole("button", { name: "Use default field route" }),
  );
  expect(screen.getByText("Hive → Bamboo → reset to owned hive")).toBeTruthy();
  expect(screen.queryByLabelText("Recorded planter routine")).toBeNull();
  expect(screen.getByLabelText("Ready image")).toHaveProperty("value", "");
  expect(enabled).toHaveProperty("disabled", true);
});

it("only offers bounded local recordings for a built-in field interaction", () => {
  const hotbar: MacroProgram = {
    version: 2,
    id: "hotbar",
    name: "Place Paper",
    accountId: "account",
    loops: 1,
    speed: 1,
    actions: [
      { kind: "keyDown", key: 30 },
      { kind: "keyUp", key: 30 },
    ],
  };
  const onChange = vi.fn();
  const track = {
    ...newPlanterTrack("Clover", 0),
    builtin: { readyImageId: 1, resultImageId: 2 },
    nextDueAt: 900,
  };
  render(
    <BssSettings
      profile={{
        ...defaultBssProfile(),
        automaticNavigation: true,
        planters: [track],
      }}
      accountId="account"
      onChange={onChange}
      disabled={false}
      section="planters"
      templates={[]}
      programs={[
        hotbar,
        { ...hotbar, id: "foreign", name: "Foreign", accountId: "other" },
        {
          ...hotbar,
          id: "walk",
          name: "Contains movement",
          actions: [
            { kind: "keyDown", key: 26 },
            { kind: "keyUp", key: 26 },
          ],
        },
        {
          ...hotbar,
          id: "long",
          name: "Too long",
          actions: [...hotbar.actions, { kind: "wait", durationMs: 20_001 }],
        },
        {
          ...hotbar,
          id: "image",
          name: "Image action",
          actions: [...hotbar.actions, { kind: "ifImage", templateId: 1 }],
        },
      ]}
    />,
  );
  fireEvent.click(
    screen.getByText("Custom routines (optional)", { selector: "summary" }),
  );
  expect(onChange).not.toHaveBeenCalled();
  const picker = screen.getByLabelText<HTMLSelectElement>("Field interaction");
  expect(Array.from(picker.options, ({ text }) => text)).toEqual([
    "Harvest (E)",
    "Place Paper",
  ]);
  fireEvent.change(picker, { target: { value: "hotbar" } });
  expect(onChange.mock.calls[0][0].planters).toEqual([
    { ...track, builtin: {}, programId: "hotbar", enabled: false },
  ]);
});
