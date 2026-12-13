import { useState } from "react";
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
import BssSettings from "./BssSettings";
import GatherFields from "./GatherFields";
import {
  addGatherField,
  fieldFromProfile,
  LEGACY_GATHER_FIELD,
  MAX_GATHER_FIELDS,
  updateGatherField,
  saveGatherDefault,
  replaceGatherField,
} from "./gatherFieldSettings";
import { BSS_FIELDS, defaultBssProfile, type BssProfile } from "./types";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: native.invoke }));

const automaticRoute = {
  enabled: true,
  hiveSlot: 1,
  beeCount: 25,
  moveMethod: "walk" as const,
  moveSpeed: 24,
  keyDelayMs: 50,
};

beforeEach(() => {
  native.invoke.mockReset().mockResolvedValue({ patterns: [], issues: [] });
});
afterEach(cleanup);

const openFieldActions = (position = 1) =>
  fireEvent.click(
    screen.getByRole("button", {
      name: new RegExp(`^Actions for gather field ${position}:`),
    }),
  );

it("uses a grouped picker and keeps backpack settings scoped to the selected gather card", () => {
  let latest = rotation();
  function Editor() {
    const [profile, setProfile] = useState(rotation);
    return (
      <BssSettings
        profile={profile}
        onChange={(next) => {
          latest = next;
          setProfile(next);
        }}
        templates={[
          {
            id: 7,
            name: "Pollen full",
            x: 4,
            y: 4,
            width: 44,
            height: 14,
            bgra: "",
          },
        ]}
        programs={[]}
        disabled={false}
      />
    );
  }
  render(<Editor />);
  const rail = screen.getByRole("navigation", { name: "Gather workspace" });
  expect(
    within(rail)
      .getByRole("button", { name: "Fields" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Add field" }));
  const picker = screen.getByLabelText<HTMLSelectElement>("Field to add");
  expect(
    Array.from(picker.querySelectorAll("optgroup"), ({ label }) => label),
  ).toContain("35 Bee Zone");
  expect(Array.from(picker.options, ({ value }) => value).sort()).toEqual(
    [...BSS_FIELDS].sort(),
  );
  fireEvent.change(picker, { target: { value: "Pepper" } });
  fireEvent.click(screen.getByRole("button", { name: "Add selected field" }));
  expect(latest.fieldRotation?.map(({ field }) => field)).toEqual([
    "Sunflower",
    "Pine Tree",
    "Pepper",
  ]);
  const editor = screen.getByRole("region", {
    name: "Gather field editor: Pepper",
  });
  fireEvent.click(
    within(editor).getByRole("button", { name: /Backpack return/ }),
  );
  expect(
    screen.queryByRole("region", { name: "Gather field editor: Pepper" }),
  ).toBeNull();
  expect(screen.getByLabelText("Selected gather field")).toHaveProperty(
    "value",
    latest.fieldRotation![2].id,
  );
  fireEvent.change(screen.getByLabelText("Full backpack image"), {
    target: { value: "7" },
  });
  expect(
    latest.fieldRotation?.map(({ backpackTemplateId }) => backpackTemplateId),
  ).toEqual([undefined, undefined, 7]);
  fireEvent.click(within(rail).getByRole("button", { name: "Boosts" }));
  expect(screen.queryByLabelText("Full backpack image")).toBeNull();
  fireEvent.click(within(rail).getByRole("button", { name: "Fields" }));
  expect(
    screen.getByRole("region", { name: "Gather field editor: Pepper" }),
  ).toBeTruthy();
  expect(
    within(
      screen.getByRole("button", { name: "Edit gather field 3: Pepper" }),
    ).getByText(/\d\d:\d\d · Rectangle/),
  ).toBeTruthy();
});

it("keeps one independent default per field and applies it when adding that field", () => {
  let profile = rotation();
  const field = {
    ...fieldFromProfile(profile, "default"),
    field: "Dandelion",
    gatherSeconds: 77,
    toolClicks: false,
    gatherShiftLock: true,
    fieldPosition: "bottomLeft" as const,
    fieldOffsetStuds: 12,
  };
  profile = saveGatherDefault(profile, field);
  profile = saveGatherDefault(profile, { ...field, gatherSeconds: 88 });
  expect(profile.fieldDefaults).toHaveLength(1);
  const added = addGatherField(profile, "first")!;
  expect(added.profile.fieldRotation![2]).toMatchObject({
    field: "Dandelion",
    gatherSeconds: 88,
    toolClicks: false,
    gatherShiftLock: true,
    fieldPosition: "bottomLeft",
    fieldOffsetStuds: 12,
  });
  expect(fieldFromProfile(profile, "copy")).not.toHaveProperty("fieldDefaults");
  const applied = replaceGatherField(
    profile,
    "second",
    profile.fieldDefaults![0],
  );
  expect(applied.fieldRotation![1]).toMatchObject({
    id: "second",
    field: "Dandelion",
    gatherSeconds: 88,
    toolClicks: false,
    gatherShiftLock: true,
    fieldPosition: "bottomLeft",
    fieldOffsetStuds: 12,
  });
  expect(applied.fieldRotation![0]).toEqual(profile.fieldRotation![0]);
});

it("does not borrow legacy routes, placement or hotbar rules when saving a card default", () => {
  const profile: BssProfile = {
    ...rotation(),
    fieldPosition: "topRight",
    fieldOffsetStuds: 13,
  };
  const card = sparseCard();
  profile.fieldRotation![1] = card;
  const defaults = saveGatherDefault(profile, card);
  expect(defaults.fieldDefaults).toEqual([{ ...card, id: expect.any(String) }]);
  const added = addGatherField(defaults, "first", false, "Pine Tree")!;
  expect(added.profile.fieldRotation![2]).toEqual({
    ...card,
    id: added.selectedId,
  });
});

it("does not fill a sparse card's options from the legacy mirror on an unrelated edit", () => {
  const profile: BssProfile = {
    ...rotation(),
    patternRotation: 180,
    backpackTemplateId: 7,
    scriptPattern: { name: "Old pattern", source: "Sleep(1000)" },
  };
  profile.fieldRotation![1] = sparseCard();
  const onChange = vi.fn<(profile: BssProfile) => void>();
  render(
    <BssSettings
      profile={profile}
      selectedFieldId="second"
      programs={[]}
      templates={[]}
      disabled={false}
      onChange={onChange}
    />,
  );
  fireEvent.change(screen.getByLabelText("Gather time (minutes)"), {
    target: { value: "2" },
  });
  const edited = onChange.mock.lastCall![0];
  expect(edited.fieldRotation![0]).toEqual(profile.fieldRotation![0]);
  expect(edited.fieldRotation![1]).toMatchObject({ gatherSeconds: 120 });
  for (const key of [
    "patternRotation",
    "backpackTemplateId",
    "scriptPattern",
    "consumables",
    "movement",
  ]) {
    expect(edited.fieldRotation![1]).not.toHaveProperty(key);
    expect(edited).toHaveProperty(key);
  }
});

it("shows tool clicks and Shift Lock up front and edits only the selected card", () => {
  let latest = rotation();
  function Editor() {
    const [profile, setProfile] = useState<BssProfile>(() => ({
      ...rotation(),
      automaticNavigation: true,
      toolClicks: false,
      gatherShiftLock: true,
      // An older card missing the settings uses field defaults, not the
      // obsolete account-level mirror from before the rotation was created.
      fieldRotation: rotation().fieldRotation!.map((field) => ({
        ...field,
        toolClicks: undefined,
        gatherShiftLock: undefined,
      })),
    }));
    return (
      <BssSettings
        profile={profile}
        programs={[]}
        templates={[]}
        disabled={false}
        onChange={(next) => {
          latest = next;
          setProfile(next);
        }}
      />
    );
  }
  render(<Editor />);
  const input = () =>
    within(screen.getByRole("group", { name: "Gather input" }));
  const clicks = () =>
    input().getByRole("checkbox", { name: "Click equipped tool" });
  const shift = () => input().getByRole("checkbox", { name: "Shift Lock" });
  expect(clicks()).toHaveProperty("checked", true);
  expect(shift()).toHaveProperty("checked", false);
  expect(shift()).toHaveProperty("disabled", false);
  fireEvent.click(clicks());
  fireEvent.click(shift());
  expect(latest.fieldRotation?.[0]).toMatchObject({
    toolClicks: false,
    gatherShiftLock: true,
  });
  expect(latest.fieldRotation?.[1]?.toolClicks).toBeUndefined();
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 2: Pine Tree" }),
  );
  expect(clicks()).toHaveProperty("checked", true);
  expect(shift()).toHaveProperty("checked", false);
});

it("leaves the Shift Lock setting visible but unavailable for recorded travel", () => {
  const onAutomaticTravelSettings = vi.fn();
  render(
    <BssSettings
      profile={defaultBssProfile()}
      programs={[]}
      templates={[]}
      disabled={false}
      onChange={vi.fn()}
      onTravelSettings={onAutomaticTravelSettings}
    />,
  );
  expect(screen.getByRole("checkbox", { name: "Shift Lock" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(
    screen.getByRole("checkbox", { name: "Click equipped tool" }),
  ).toHaveProperty("disabled", false);
  expect(screen.getByText("Requires Automatic travel")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Automatic travel settings" }),
  );
  expect(onAutomaticTravelSettings).toHaveBeenCalledOnce();
});

it("edits the selected card's field position and does not inherit the legacy mirror", () => {
  const initial: BssProfile = {
    ...rotation(),
    automaticNavigation: true,
    fieldPosition: "bottomLeft",
    fieldOffsetStuds: 16,
  };
  initial.fieldRotation = initial.fieldRotation!.map((field) => ({
    ...field,
    fieldPosition: undefined,
    fieldOffsetStuds: undefined,
  }));
  const onChange = vi.fn();
  function Editor() {
    const [profile, setProfile] = useState(initial);
    return (
      <BssSettings
        profile={profile}
        navigationInfo={automaticRoute}
        onChange={(next) => {
          onChange(next);
          setProfile(next);
        }}
        templates={[]}
        programs={[]}
        disabled={false}
      />
    );
  }
  render(<Editor />);
  const open = () => {
    const summary = screen.getByText("Field position").closest("summary")!;
    if (!summary.closest("details")!.open) fireEvent.click(summary);
  };
  const picker = () =>
    within(screen.getByRole("group", { name: "Gather start position" }));
  const distance = () => screen.getByLabelText("Offset distance (studs)");
  open();
  expect(picker().getAllByRole("radio")).toHaveLength(9);
  expect(picker().getByRole("radio", { name: "Center" })).toHaveProperty(
    "checked",
    true,
  );
  expect(distance()).toHaveProperty("disabled", true);
  fireEvent.click(picker().getByRole("radio", { name: "Top right" }));
  expect(distance()).toHaveProperty("value", "8");
  fireEvent.change(distance(), { target: { value: "5" } });
  const saved: BssProfile = onChange.mock.lastCall![0];
  expect(saved.fieldRotation![0]).toMatchObject({
    fieldPosition: "topRight",
    fieldOffsetStuds: 5,
  });
  expect(saved.fieldRotation![1]).toEqual(initial.fieldRotation![1]);
  expect(saved.fieldPosition).toBe("bottomLeft");
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 2: Pine Tree" }),
  );
  open();
  expect(picker().getByRole("radio", { name: "Center" })).toHaveProperty(
    "checked",
    true,
  );
  const duplicated = addGatherField(saved, "first", true)!;
  expect(duplicated.profile.fieldRotation![2]).toMatchObject({
    fieldPosition: "topRight",
    fieldOffsetStuds: 5,
  });
  const added = addGatherField(saved, "first", false, "Clover")!;
  expect(added.profile.fieldRotation![2]).toMatchObject({
    fieldPosition: "center",
    fieldOffsetStuds: 8,
  });
});

it("explains why field position is inactive without clearing a recorded or Lua card", () => {
  const onChange = vi.fn();
  const profile: BssProfile = {
    ...defaultBssProfile(),
    fieldPosition: "bottomRight",
    fieldOffsetStuds: 9,
  };
  const editor = (pattern: BssProfile["pattern"], enabled: boolean) => (
    <BssSettings
      profile={{ ...profile, pattern }}
      navigationInfo={{ ...automaticRoute, enabled }}
      programs={[]}
      templates={[]}
      disabled={false}
      onChange={onChange}
    />
  );
  const { rerender } = render(editor("rectangle", false));
  fireEvent.click(screen.getByText("Field position").closest("summary")!);
  const selected = () => screen.getByRole("radio", { name: "Bottom right" });
  expect(screen.getByText(/Recorded travel keeps its saved/)).toBeTruthy();
  expect(selected().matches(":disabled")).toBe(true);
  expect(selected()).toHaveProperty("checked", true);
  rerender(editor("script", true));
  expect(
    screen.getByText(/Lua patterns keep their own alignment/),
  ).toBeTruthy();
  expect(selected().matches(":disabled")).toBe(true);
  rerender(editor("snake", true));
  expect(selected().matches(":disabled")).toBe(false);
  expect(selected()).toHaveProperty("checked", true);
  expect(screen.getByLabelText("Offset distance (studs)")).toHaveProperty(
    "value",
    "9",
  );
  expect(onChange).not.toHaveBeenCalled();
});

it.each(["missing", "recorded"] as const)(
  "keeps placement inactive when saved Game travel is %s despite a legacy profile flag",
  (mode) => {
    const onChange = vi.fn();
    render(
      <BssSettings
        profile={{
          ...defaultBssProfile(),
          automaticNavigation: true,
          fieldPosition: "topRight",
          fieldOffsetStuds: 16,
        }}
        navigationInfo={
          mode === "recorded"
            ? { ...automaticRoute, enabled: false }
            : undefined
        }
        programs={[]}
        templates={[]}
        disabled={false}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText("Field position").closest("summary")!);
    const position = screen.getByRole("radio", { name: "Top right" });
    expect(position).toHaveProperty("checked", true);
    expect(position.matches(":disabled")).toBe(true);
    expect(screen.getByLabelText("Offset distance (studs)")).toHaveProperty(
      "value",
      "16",
    );

    fireEvent.click(screen.getByText("Route preview").closest("summary")!);
    expect(
      screen.getByRole("img", { name: /relative to the starting point/ }),
    ).toBeTruthy();
    expect(screen.queryByText("Placement overlay")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  },
);

it("supports drag reordering while keeping the selected card identity", () => {
  const onChange = vi.fn();
  const profile = rotation();
  render(
    <GatherFields
      profile={profile}
      selectedId="second"
      onSelect={vi.fn()}
      onChange={onChange}
      disabled={false}
    />,
  );
  const source = screen.getByRole("button", {
    name: "Edit gather field 2: Pine Tree",
  });
  const target = screen.getByRole("button", {
    name: "Edit gather field 1: Sunflower",
  });
  const dataTransfer = { effectAllowed: "", setData: vi.fn() };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  expect(
    onChange.mock.calls[0][0].fieldRotation.map(({ id }: { id: string }) => id),
  ).toEqual(["second", "first"]);
  expect(profile.fieldRotation![0].id).toBe("first");
});

it("pastes a validated field into the selected card without replacing other cards", async () => {
  const profile = rotation();
  const onChange = vi.fn();
  native.invoke.mockResolvedValue({
    ...profile.fieldRotation![1],
    id: "foreign-id",
    accountId: "never-copy",
  });
  render(
    <GatherFields
      profile={profile}
      selectedId="first"
      onSelect={vi.fn()}
      onChange={onChange}
      disabled={false}
    />,
  );
  openFieldActions();
  fireEvent.click(screen.getByRole("button", { name: "Paste field" }));
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  const pasted = onChange.mock.calls[0][0];
  expect(pasted.fieldRotation[0]).toMatchObject({
    id: "first",
    field: "Pine Tree",
  });
  expect(pasted.fieldRotation[0]).not.toHaveProperty("accountId");
  expect(pasted.fieldRotation[1]).toEqual(profile.fieldRotation![1]);
});

it("pastes into a legacy profile without keeping the previous field's options", async () => {
  const { fieldRotation: _cards, ...profile } = rotation();
  const settings: BssProfile = {
    ...profile,
    loops: 3,
    jobPriority: "collectionsFirst",
    automaticNavigation: false,
    collections: [],
    fieldDefaults: [sparseCard()],
    scriptPattern: { name: "Old pattern", source: "Sleep(1000)" },
  };
  const onChange = vi.fn<(profile: BssProfile) => void>();
  native.invoke.mockResolvedValue({
    ...sparseCard(),
    fieldPosition: "bottomLeft",
    fieldOffsetStuds: 11,
  });
  render(
    <GatherFields
      profile={settings}
      selectedId={LEGACY_GATHER_FIELD}
      onSelect={vi.fn()}
      onChange={onChange}
      disabled={false}
    />,
  );
  openFieldActions();
  fireEvent.click(screen.getByRole("button", { name: "Paste field" }));
  await screen.findByText("Field pasted. Save to apply.");
  const pasted = onChange.mock.lastCall![0];
  expect(pasted).toMatchObject({
    field: "Pine Tree",
    fieldPosition: "bottomLeft",
    fieldOffsetStuds: 11,
    loops: 3,
    jobPriority: "collectionsFirst",
    automaticNavigation: false,
  });
  expect(pasted.planters).toBe(settings.planters);
  expect(pasted.collections).toBe(settings.collections);
  expect(pasted.fieldDefaults).toBe(settings.fieldDefaults);
  expect(pasted.fieldRotation).toBeUndefined();
  expect(pasted.routeProgramId).toBeUndefined();
  expect(pasted.returnProgramId).toBeUndefined();
  expect(pasted.scriptPattern).toBeUndefined();
  expect(pasted.consumables).toBeUndefined();
  expect(pasted).not.toHaveProperty("id");
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("macro_command", {
    action: "pasteField",
  });
});

it("discards a pending clipboard result after the edited profile changes", async () => {
  const profile = rotation();
  let resolve!: (value: unknown) => void;
  native.invoke.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const onChange = vi.fn();
  const props = {
    profile,
    selectedId: "first",
    onSelect: vi.fn(),
    onChange,
    disabled: false,
  };
  const view = render(<GatherFields {...props} />);
  openFieldActions();
  fireEvent.click(screen.getByRole("button", { name: "Paste field" }));
  view.rerender(<GatherFields {...props} profile={{ ...profile, loops: 8 }} />);
  await act(async () => {
    resolve(profile.fieldRotation![1]);
  });
  expect(onChange).not.toHaveBeenCalled();
});

function sparseCard() {
  return {
    id: "second",
    field: "Pine Tree",
    pattern: "rectangle" as const,
    gatherSeconds: 60,
    moveMs: 500,
    rows: 4,
    convertSeconds: 0,
  };
}

function rotation(): BssProfile {
  const profile = {
    ...defaultBssProfile(),
    movement: { speedStudsPerSecond: 24, keyDelayMs: 50, legStuds: 12 },
    routeProgramId: "out-one",
    returnProgramId: "back-one",
    consumables: [
      { id: "hotbar", slot: 1, intervalSeconds: 300, enabled: true },
    ],
  };
  return {
    ...profile,
    fieldRotation: [
      fieldFromProfile(profile, "first"),
      {
        ...fieldFromProfile(profile, "second"),
        field: "Pine Tree",
        gatherSeconds: 1200,
        routeProgramId: "out-two",
        returnProgramId: "back-two",
      },
    ],
  };
}

it("snapshots only field settings and adds a distinct field without inheriting its routes", () => {
  const profile = rotation();
  const original = structuredClone(profile);
  const snapshot = fieldFromProfile(profile, "new");
  for (const key of ["loops", "planters", "collections", "fieldRotation"])
    expect(snapshot).not.toHaveProperty(key);
  snapshot.consumables![0].slot = 9;
  expect(profile).toEqual(original);
  const added = addGatherField(profile, "second")!;
  const fields = added.profile.fieldRotation!;
  expect(fields).toHaveLength(3);
  expect(fields[2]).toMatchObject({
    id: added.selectedId,
    field: "Dandelion",
    gatherSeconds: 1200,
  });
  expect(fields[2].routeProgramId).toBeUndefined();
  expect(fields[2].returnProgramId).toBeUndefined();
  expect(profile).toEqual(original);
  const duplicated = addGatherField(profile, "second", true)!;
  expect(duplicated.profile.fieldRotation![2]).toMatchObject({
    field: "Pine Tree",
    routeProgramId: "out-two",
    returnProgramId: "back-two",
  });
});

it("updates the chosen snapshot and globals without replacing other fields or legacy profiles", () => {
  const profile = rotation();
  const second = profile.fieldRotation![1];
  const edited = {
    ...profile,
    ...second,
    patternWidth: 3,
    loops: 4,
    consumables: [
      { id: "changed", slot: 4, intervalSeconds: 600, enabled: true },
    ],
  };
  const updated = updateGatherField(profile, second.id, edited);
  expect(updated.fieldRotation![0]).toEqual(profile.fieldRotation![0]);
  expect(updated.fieldRotation![1]).toMatchObject({
    patternWidth: 3,
    consumables: edited.consumables,
  });
  expect(updated.loops).toBe(4);
  expect(updated.planters).toBe(profile.planters);
  expect(updated.field).toBe(profile.field);
  expect(updated.fieldRotation![1]).not.toHaveProperty("fieldRotation");
  const legacy = defaultBssProfile();
  expect(updateGatherField(legacy, LEGACY_GATHER_FIELD, edited)).toBe(edited);
});

it("preserves a legacy field on Add and reorders/deletes by stable card identity", () => {
  function Editor() {
    const [profile, setProfile] = useState(defaultBssProfile);
    const [selected, setSelected] = useState(LEGACY_GATHER_FIELD);
    return (
      <GatherFields
        profile={profile}
        selectedId={selected}
        onSelect={setSelected}
        onChange={setProfile}
        disabled={false}
      />
    );
  }
  render(<Editor />);
  openFieldActions();
  expect(screen.getByRole("button", { name: "Delete field" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add field" }));
  expect(
    screen.getByRole("button", { name: "Edit gather field 1: Sunflower" }),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Edit gather field 2: Dandelion" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  openFieldActions(2);
  fireEvent.click(screen.getByRole("button", { name: "Move field earlier" }));
  expect(
    screen
      .getByRole("button", { name: "Edit gather field 1: Dandelion" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  openFieldActions();
  fireEvent.click(screen.getByRole("button", { name: "Delete field" }));
  expect(
    screen
      .getByRole("button", { name: "Edit gather field 1: Sunflower" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
});

it("bounds the card count and disables every list mutation while unavailable", () => {
  const profile = rotation();
  profile.fieldRotation = Array.from(
    { length: MAX_GATHER_FIELDS },
    (_, index) => fieldFromProfile(profile, `field-${index}`),
  );
  expect(addGatherField(profile, "field-0")).toBeNull();
  const onChange = vi.fn();
  render(
    <GatherFields
      profile={profile}
      selectedId="field-1"
      onSelect={vi.fn()}
      onChange={onChange}
      disabled
    />,
  );
  for (const button of screen.getAllByRole("button")) {
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
  }
  expect(onChange).not.toHaveBeenCalled();
});

it("edits each field's routes and backpack trigger without leaking changes to other cards", () => {
  const saved: BssProfile[] = [];
  function Editor() {
    const [profile, setProfile] = useState(rotation);
    return (
      <BssSettings
        profile={profile}
        onChange={(next) => {
          saved.push(next);
          setProfile(next);
        }}
        programs={[
          {
            version: 2,
            id: "new-out",
            name: "New outbound",
            actions: [{ kind: "wait", durationMs: 100 }],
            speed: 1,
            loops: 1,
          },
        ]}
        templates={[
          {
            id: 5,
            name: "Full bag",
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            bgra: "AAAAAA==",
          },
        ]}
        disabled={false}
        section="settings"
      />
    );
  }
  render(<Editor />);
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 2: Pine Tree" }),
  );
  fireEvent.change(screen.getByLabelText("Hive-to-field route"), {
    target: { value: "new-out" },
  });
  fireEvent.change(screen.getByLabelText("Full backpack image"), {
    target: { value: "5" },
  });
  const result = saved[saved.length - 1];
  expect(result.fieldRotation![1]).toMatchObject({
    routeProgramId: "new-out",
    backpackTemplateId: 5,
  });
  expect(result.fieldRotation![0]).toMatchObject({ routeProgramId: "out-one" });
  expect(result.fieldRotation![0].backpackTemplateId).toBeUndefined();
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 1: Sunflower" }),
  );
  expect(screen.getByLabelText("Full backpack image")).toHaveProperty(
    "value",
    "",
  );
});

it("does not show or apply the legacy route when a Gather card has no route in that direction", () => {
  const profile = rotation();
  delete profile.fieldRotation![1].returnProgramId;
  const onChange = vi.fn();
  render(
    <BssSettings
      profile={profile}
      onChange={onChange}
      programs={[
        {
          version: 2,
          id: "back-one",
          name: "Return from Sunflower",
          actions: [{ kind: "wait", durationMs: 100 }],
          speed: 1,
          loops: 1,
        },
      ]}
      templates={[]}
      disabled={false}
      section="settings"
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 2: Pine Tree" }),
  );
  const inbound = screen.getByLabelText("Field-to-hive route");
  expect(inbound).toHaveProperty("value", "");
  fireEvent.change(screen.getByLabelText("Hive-to-field route"), {
    target: { value: "" },
  });
  expect(
    onChange.mock.lastCall?.[0].fieldRotation[1].returnProgramId,
  ).toBeUndefined();
  expect(onChange.mock.lastCall?.[0].fieldRotation[0].returnProgramId).toBe(
    "back-one",
  );
});

it("discards an asynchronous pattern import after switching the selected field", async () => {
  let finish!: (value: unknown) => void;
  native.invoke.mockImplementation(async (_command, args) =>
    args.action === "patternSources"
      ? {
          patterns: [
            { id: "test.lua", name: "Test pattern", source: "Sleep(1000)" },
          ],
          issues: [],
        }
      : new Promise((resolve) => {
          finish = resolve;
        }),
  );
  const onChange = vi.fn();
  render(
    <BssSettings
      profile={rotation()}
      onChange={onChange}
      programs={[]}
      templates={[]}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByLabelText("Pattern library"));
  await screen.findByRole("option", { name: "Test pattern" });
  fireEvent.click(screen.getByRole("button", { name: "Use pattern" }));
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 2: Pine Tree" }),
  );
  await act(async () =>
    finish({
      durationMs: 1000,
      metadata: { width: 1, length: 1, repetitions: 1, alignment: 0 },
    }),
  );
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps field actions behind each card's overflow and targets the selected card", () => {
  let latest = rotation();
  function Editor() {
    const [profile, setProfile] = useState(rotation);
    const [selected, setSelected] = useState("first");
    return (
      <GatherFields
        profile={profile}
        selectedId={selected}
        onSelect={setSelected}
        onChange={(next) => {
          latest = next;
          setProfile(next);
        }}
        disabled={false}
      />
    );
  }
  render(<Editor />);
  expect(screen.queryByRole("button", { name: "Duplicate field" })).toBeNull();
  const secondActions = screen.getByRole("button", {
    name: "Actions for gather field 2: Pine Tree",
  });
  fireEvent.click(secondActions);
  expect(secondActions.getAttribute("aria-expanded")).toBe("true");
  expect(
    screen
      .getByRole("button", { name: "Edit gather field 2: Pine Tree" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Duplicate field" })).toBeNull();
  expect(document.activeElement).toBe(secondActions);
  fireEvent.click(secondActions);
  fireEvent.click(screen.getByRole("button", { name: "Duplicate field" }));
  expect(latest.fieldRotation).toHaveLength(3);
  expect(latest.fieldRotation![2]).toMatchObject({
    field: "Pine Tree",
    routeProgramId: "out-two",
    returnProgramId: "back-two",
  });
  expect(latest.fieldRotation![2].id).not.toBe("second");
  expect(screen.queryByRole("button", { name: "Duplicate field" })).toBeNull();
});

it("keeps clipboard work exclusive and drops a result after the selected card changes", async () => {
  const profile = rotation();
  let finish!: (value: unknown) => void;
  native.invoke.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const props = {
    profile,
    selectedId: "first",
    onSelect: vi.fn(),
    onChange: vi.fn(),
    disabled: false,
  };
  const view = render(<GatherFields {...props} />);
  openFieldActions();
  fireEvent.click(screen.getByRole("button", { name: "Paste field" }));
  for (const button of screen.getAllByRole("button"))
    expect(button).toHaveProperty("disabled", true);
  view.rerender(<GatherFields {...props} selectedId="second" />);
  await act(async () => finish(profile.fieldRotation![1]));
  expect(props.onChange).not.toHaveBeenCalled();
  expect(screen.queryByText("Field pasted.", { exact: false })).toBeNull();
  expect(screen.getByRole("button", { name: "Add field" })).toHaveProperty(
    "disabled",
    false,
  );
});

it("keeps the selected field editor open and preserves Size, Align and Misc edits", async () => {
  let latest = rotation();
  function Editor() {
    const [profile, setProfile] = useState(rotation);
    return (
      <BssSettings
        profile={profile}
        onChange={(next) => {
          latest = next;
          setProfile(next);
        }}
        programs={[]}
        templates={[]}
        disabled={false}
      />
    );
  }
  render(<Editor />);
  expect(
    screen.getByRole("region", { name: "Gather field editor: Sunflower" }),
  ).toBeTruthy();
  expect(
    screen.getByLabelText("Pattern library").closest("details"),
  ).toHaveProperty("open", false);
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 1: Sunflower" }),
  );
  expect(
    screen.queryByRole("region", { name: "Gather field editor: Sunflower" }),
  ).toBeNull();
  openFieldActions(2);
  expect(
    screen.queryByRole("region", { name: "Gather field editor: Pine Tree" }),
  ).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(
    screen.getByRole("button", { name: "Edit gather field 2: Pine Tree" }),
  );
  expect(
    screen.getByRole("region", { name: "Gather field editor: Pine Tree" }),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("group", { name: "Gather field 2: Pine Tree" })
      .contains(
        screen.getByRole("region", { name: "Gather field editor: Pine Tree" }),
      ),
  ).toBe(true);
  fireEvent.change(screen.getByLabelText("Length"), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText("Pattern repetitions"), {
    target: { value: "3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Pattern alignment" }));
  fireEvent.change(screen.getByLabelText("Pattern direction"), {
    target: { value: "90" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Gather options" }));
  fireEvent.click(
    within(
      screen.getByRole("group", { name: "Gather time presets" }),
    ).getByRole("button", { name: "10m" }),
  );
  expect(screen.getByLabelText("Gather time (minutes)")).toHaveProperty(
    "value",
    "10",
  );
  fireEvent.click(screen.getByLabelText("Mirror pattern"));
  fireEvent.change(screen.getByLabelText("Minimum before return (seconds)"), {
    target: { value: "30" },
  });
  expect(screen.queryByLabelText("Sprinkler hotbar slot")).toBeNull();
  fireEvent.change(screen.getByLabelText("Field rounds (0 = continuous)"), {
    target: { value: "3" },
  });
  expect(latest.loops).toBe(3);
  expect(latest.fieldRotation![1]).toMatchObject({
    gatherSeconds: 600,
    patternLength: 2,
    patternRepetitions: 3,
    patternRotation: 90,
    patternInvert: true,
    minimumGatherSeconds: 30,
    routeProgramId: "out-two",
    returnProgramId: "back-two",
  });
  expect(latest.fieldRotation![0]).toEqual(rotation().fieldRotation![0]);
  expect(
    screen.getByRole("img", {
      name: "rectangle path relative to the starting point",
    }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith("macro_command", {
      action: "patternSources",
    }),
  );
});
