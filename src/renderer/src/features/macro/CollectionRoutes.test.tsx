import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import routeCatalog from "../../../../../native/macro/routes/catalog.json";
import CollectionRoutes from "./CollectionRoutes";
import { fieldFromProfile } from "./gatherFieldSettings";
import {
  defaultBssProfile,
  type BssProfile,
  type CollectionSchedule,
  type MacroProgram,
} from "./types";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: native.invoke }));

afterEach(() => {
  cleanup();
  native.invoke.mockReset();
  vi.useRealTimers();
});

const routine = (name = "Dispenser trip") =>
  within(screen.getByRole("region", { name }));
const edit = (name = "Dispenser trip") =>
  fireEvent.click(routine(name).getByRole("button", { name: `Edit ${name}` }));
const addRoutine = () => screen.getByRole("button", { name: "Add routine" });
const picker = () =>
  within(screen.getByRole("region", { name: "Choose a destination" }));
const searchDestinations = () =>
  picker().getByRole("searchbox", { name: "Search destinations" });
const chooseDestination = (name: string) => {
  fireEvent.click(addRoutine());
  fireEvent.click(picker().getByRole("button", { name }));
};
const openDetails = (name: string) =>
  fireEvent.click(screen.getByText(name, { selector: "summary", exact: true }));
const filter = (label: "Category filter" | "Show routines", value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("adds an opted-out automatic attempt routine without recorded travel routes", () => {
  function Harness() {
    const [saved, setSaved] = useState<BssProfile>({
      ...defaultBssProfile(),
      automaticNavigation: true,
    });
    return (
      <>
        <CollectionRoutes
          profile={saved}
          programs={[]}
          accountId="account"
          onChange={setSaved}
        />
        <output>{JSON.stringify(saved.collections)}</output>
      </>
    );
  }
  render(<Harness />);
  expect(screen.queryByText(/Save an account-owned round trip/)).toBeNull();
  chooseDestination("Honey Dispenser");
  const enable = screen.getByRole("checkbox", {
    name: "Enable Honey Dispenser",
  });
  expect(enable).toHaveProperty("checked", false);
  expect(enable).toHaveProperty("disabled", false);
  expect(
    screen
      .getByRole("spinbutton", { name: "Minutes between attempts" })
      .getAttribute("min"),
  ).toBe("60");
  fireEvent.click(enable);
  expect(JSON.parse(screen.getByRole("status").textContent!)[0]).toMatchObject({
    builtin: "honeydis",
    programId: "",
    enabled: true,
    intervalMinutes: 60,
  });
});

it("switches a dormant recorded job to a builtin and clears its old route and timer", () => {
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={{
        ...profile([job({ nextDueAt: 12345 })]),
        automaticNavigation: true,
      }}
      programs={[route("valid")]}
      accountId="account"
      onChange={onChange}
    />,
  );
  expect(
    screen.getByRole("checkbox", { name: "Enable Dispenser trip" }),
  ).toHaveProperty("disabled", true);
  edit();
  expect(screen.getByLabelText("Recorded hive round trip")).toHaveProperty(
    "value",
    "valid",
  );
  const switchTarget = screen.getByText("Switch to a built-in target", {
    selector: "summary",
  });
  expect(switchTarget.closest("details")).toHaveProperty("open", false);
  fireEvent.click(switchTarget);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Collection target"), {
    target: { value: "clock" },
  });
  expect(
    (onChange.mock.calls[0][0] as BssProfile).collections![0],
  ).toMatchObject({
    builtin: "clock",
    programId: "",
    name: "Wealth Clock",
    category: "buff",
    nextDueAt: 0,
    intervalMinutes: 60,
    enabled: false,
  });
});

it("blocks duplicate automatic targets and preserves dormant builtins in recorded mode", () => {
  const first = job({ builtin: "honeydis", programId: "", enabled: true });
  const second = job({
    id: "second",
    name: "Second",
    builtin: "honeydis",
    programId: "",
  });
  const onChange = vi.fn();
  const view = render(
    <CollectionRoutes
      profile={{ ...profile([first, second]), automaticNavigation: true }}
      programs={[]}
      accountId="account"
      onChange={onChange}
    />,
  );
  expect(
    screen.getByRole("checkbox", { name: "Enable Second" }),
  ).toHaveProperty("disabled", true);
  expect(routine("Second").getByText("Needs setup")).toBeTruthy();
  expect(
    routine("Second").getByText(
      "This target is already enabled in another routine.",
    ),
  ).toBeTruthy();
  view.rerender(
    <CollectionRoutes
      profile={profile([{ ...second, intervalMinutes: 83, nextDueAt: 1_000 }])}
      programs={[route("valid")]}
      accountId="account"
      onChange={onChange}
    />,
  );
  expect(
    screen.getByRole("checkbox", { name: "Enable Second" }),
  ).toHaveProperty("disabled", true);
  edit("Second");
  expect(screen.getByLabelText("Collection target")).toHaveProperty(
    "value",
    "honeydis",
  );
  expect(screen.queryByLabelText("Recorded hive round trip")).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(
    routine("Second").getByRole("button", {
      name: "Use a recorded round trip instead",
    }),
  );
  const recordedDraft = onChange.mock.calls[0][0] as BssProfile;
  expect(recordedDraft.collections![0]).toMatchObject({
    builtin: undefined,
    enabled: false,
    intervalMinutes: 83,
    nextDueAt: 0,
    programId: "",
  });
  view.rerender(
    <CollectionRoutes
      profile={recordedDraft}
      programs={[route("valid")]}
      accountId="account"
      onChange={onChange}
    />,
  );
  expect(document.activeElement).toBe(
    screen.getByLabelText("Recorded hive round trip"),
  );
  fireEvent.change(screen.getByLabelText("Recorded hive round trip"), {
    target: { value: "valid" },
  });
  const changed = (onChange.mock.calls[1][0] as BssProfile).collections![0];
  expect(changed.builtin).toBeUndefined();
  expect(changed.programId).toBe("valid");
  expect(changed.intervalMinutes).toBe(83);
});

it("uses every actual field card's hive routes instead of stale legacy settings", () => {
  const saved = profile([job()]);
  saved.fieldRotation = [
    fieldFromProfile(saved, "one"),
    fieldFromProfile(saved, "two"),
  ];
  saved.routeProgramId = undefined;
  saved.returnProgramId = undefined;
  const props = {
    profile: saved,
    programs: [route("valid"), ...gatherRoutes()],
    accountId: "account",
    onChange: vi.fn(),
  };
  const view = render(<CollectionRoutes {...props} />);
  expect(
    screen.getByRole("checkbox", { name: "Enable Dispenser trip" }),
  ).toHaveProperty("disabled", false);
  const changed = structuredClone(saved);
  changed.fieldRotation![1].returnProgramId = undefined;
  view.rerender(<CollectionRoutes {...props} profile={changed} />);
  expect(
    screen.getByRole("checkbox", { name: "Enable Dispenser trip" }),
  ).toHaveProperty("disabled", true);
});
const route = (
  id: string,
  changes: Partial<MacroProgram> = {},
): MacroProgram => ({
  version: 2,
  id,
  name: id,
  accountId: "account",
  speed: 1,
  loops: 1,
  actions: [
    { kind: "keyDown", key: 26 },
    { kind: "keyUp", key: 26 },
  ],
  ...changes,
});
const job = (
  changes: Partial<CollectionSchedule> = {},
): CollectionSchedule => ({
  id: "collection",
  name: "Dispenser trip",
  category: "dispenser",
  programId: "valid",
  intervalMinutes: 60,
  nextDueAt: 0,
  enabled: false,
  ...changes,
});
const profile = (collections: CollectionSchedule[] = []): BssProfile => ({
  ...defaultBssProfile(),
  routeProgramId: "outbound",
  returnProgramId: "inbound",
  collections,
});
const gatherRoutes = () =>
  ["outbound", "inbound"].map((id) => route(id, { accountId: undefined }));

it("previews the Blender approach only on request and only with saved Automatic travel", async () => {
  native.invoke.mockResolvedValue({
    file: "paths/collections/blender.lua",
    estimatedSeconds: 25.7,
    stepCount: 12,
    usesCannon: true,
    points: [{ x: 0, y: 0, cannon: false }],
  });
  const props = {
    profile: {
      ...profile([job({ name: "Blender", builtin: "blender", programId: "" })]),
      automaticNavigation: true,
    },
    programs: [],
    accountId: "account",
    onChange: vi.fn(),
  };
  const navigation = {
    enabled: true,
    hiveSlot: 4,
    beeCount: 35,
    moveMethod: "cannon" as const,
    moveSpeed: 28,
    keyDelayMs: 50,
  };
  const { rerender } = render(<CollectionRoutes {...props} />);
  expect(
    routine("Blender").getByText(/Blender visits attempt one interaction/),
  ).toBeTruthy();
  expect(
    routine("Blender").getByRole("checkbox", { name: "Enable Blender" }),
  ).toHaveProperty("checked", false);
  edit("Blender");
  expect(native.invoke).not.toHaveBeenCalled();
  const preview = routine("Blender").getByRole("button", {
    name: "Preview approach",
  });
  fireEvent.click(preview);
  expect(
    screen.getByText(
      /Save Automatic travel in Game → Routing to preview this approach/,
    ),
  ).toBeTruthy();
  expect(native.invoke).not.toHaveBeenCalled();
  rerender(<CollectionRoutes {...props} navigation={navigation} />);
  expect(
    await screen.findByText(
      /~25\.7s estimated travel · 12 route steps · Cannon checkpoint/,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(/From saved preferred Hive 4\. Outbound only/),
  ).toBeTruthy();
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("macro_command", {
    action: "routePreview",
    program: {
      kind: "collect",
      name: "blender",
      hiveSlot: 4,
      hiveBees: 35,
      moveMethod: "cannon",
      moveSpeed: 28,
      keyDelayMs: 50,
    },
  });
  rerender(
    <CollectionRoutes
      {...props}
      navigation={{ ...navigation, enabled: false }}
    />,
  );
  expect(screen.queryByText(/estimated travel/)).toBeNull();
  expect(native.invoke).toHaveBeenCalledTimes(1);
  expect(props.onChange).not.toHaveBeenCalled();
});

it("does not offer to enable a recorded routine when Gather travel IDs are missing or unusable", () => {
  const props = {
    profile: profile([job()]),
    programs: [route("valid"), route("outbound", { accountId: undefined })],
    accountId: "account",
    onChange: vi.fn(),
  };
  const { rerender } = render(<CollectionRoutes {...props} />);
  const enable = screen.getByRole("checkbox", {
    name: "Enable Dispenser trip",
  });
  expect(
    routine().getByText("Complete the Gather routes under Recorded routines."),
  ).toBeTruthy();
  expect(enable).toHaveProperty("disabled", true);
  rerender(
    <CollectionRoutes
      {...props}
      programs={[...props.programs, route("inbound", { loops: 2 })]}
    />,
  );
  expect(enable).toHaveProperty("disabled", true);
  rerender(
    <CollectionRoutes
      {...props}
      programs={[...props.programs, route("inbound", { accountId: "other" })]}
    />,
  );
  expect(enable).toHaveProperty("disabled", true);
  rerender(
    <CollectionRoutes
      {...props}
      programs={[...props.programs, route("inbound")]}
    />,
  );
  expect(enable).toHaveProperty("disabled", false);
});

it("does not carry a previous recording's cooldown to its replacement", () => {
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={profile([
        job({ enabled: true, intervalMinutes: 83, nextDueAt: 3_601_000 }),
      ])}
      programs={[route("valid"), route("replacement"), ...gatherRoutes()]}
      accountId="account"
      onChange={onChange}
    />,
  );
  edit();
  fireEvent.change(screen.getByLabelText("Recorded hive round trip"), {
    target: { value: "replacement" },
  });
  expect(onChange.mock.calls[0][0].collections[0]).toMatchObject({
    programId: "replacement",
    intervalMinutes: 83,
    nextDueAt: 0,
    enabled: true,
  });
});

it("uses a disabled built-in target on an older profile before Automatic travel is saved", () => {
  const onChange = vi.fn();
  const onAutomaticTravelSettings = vi.fn();
  const props = {
    programs: [],
    accountId: "account",
    onChange,
    onAutomaticTravelSettings,
  };
  const { rerender } = render(
    <CollectionRoutes {...props} profile={defaultBssProfile()} />,
  );
  expect(screen.getByText(/No collections yet/)).toBeTruthy();
  expect(
    screen
      .getByText("Recorded routines", { selector: "summary" })
      .closest("details"),
  ).toHaveProperty("open", false);
  chooseDestination("Honey Dispenser");
  const draft = onChange.mock.calls[0][0] as BssProfile;
  expect(draft.collections).toHaveLength(1);
  expect(draft.collections?.[0]).toMatchObject({
    name: "Honey Dispenser",
    builtin: "honeydis",
    programId: "",
    enabled: false,
    nextDueAt: 0,
    intervalMinutes: 60,
  });
  expect(draft.collections?.[0].id).toBeTruthy();
  expect(draft.automaticNavigation).toBeFalsy();
  rerender(<CollectionRoutes {...props} profile={draft} />);
  const enable = screen.getByRole("checkbox", {
    name: "Enable Honey Dispenser",
  });
  expect(enable).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "Open Game → Routing" }));
  expect(onAutomaticTravelSettings).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledTimes(1);
  rerender(
    <CollectionRoutes
      {...props}
      profile={{ ...draft, automaticNavigation: true }}
    />,
  );
  expect(enable).toHaveProperty("disabled", false);
  expect(enable).toHaveProperty("checked", false);
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("keeps list filters separate from browsing destinations and only adds the chosen target", () => {
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={profile([
        job(),
        job({ id: "buff", name: "Buff trip", category: "buff" }),
      ])}
      programs={[route("valid")]}
      accountId="account"
      onChange={onChange}
    />,
  );
  filter("Category filter", "buff");
  expect(screen.queryByRole("region", { name: "Dispenser trip" })).toBeNull();
  expect(screen.getByRole("region", { name: "Buff trip" })).toBeTruthy();
  fireEvent.click(addRoutine());
  expect(onChange).not.toHaveBeenCalled();
  expect(picker().getByRole("heading", { name: "Buffs" })).toBeTruthy();
  expect(picker().getByRole("heading", { name: "Dispensers" })).toBeTruthy();
  fireEvent.click(
    picker().getByRole("button", { name: "Blueberry Dispenser" }),
  );
  expect(
    (onChange.mock.calls[0][0] as BssProfile).collections?.at(-1),
  ).toMatchObject({
    category: "dispenser",
    builtin: "blueberrydis",
    intervalMinutes: 240,
    enabled: false,
    nextDueAt: 0,
    programId: "",
  });
  expect(screen.getByLabelText("Category filter")).toHaveProperty(
    "value",
    "all",
  );
});

it("searches the grouped catalog without changing the profile and restores focus on cancel", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={{
        ...profile([
          job({ builtin: "honeydis", programId: "", enabled: true }),
          job({
            id: "blueberry",
            builtin: "blueberrydis",
            programId: "",
            enabled: false,
          }),
        ]),
        automaticNavigation: true,
      }}
      programs={[]}
      accountId="account"
      onChange={onChange}
    />,
  );
  const add = addRoutine();
  add.focus();
  await user.keyboard("{Enter}");
  expect(add.getAttribute("aria-expanded")).toBe("true");
  const search = searchDestinations();
  expect(document.activeElement).toBe(search);
  expect(
    picker().queryByRole("button", { name: "Honey Dispenser" }),
  ).toBeNull();
  expect(
    picker().queryByRole("button", { name: "Blueberry Dispenser" }),
  ).toBeNull();
  await user.type(search, "MEMORY match");
  expect(picker().getByText("5 destinations")).toBeTruthy();
  expect(picker().queryByRole("heading", { name: "Dispensers" })).toBeNull();
  await user.clear(search);
  await user.type(search, "onett lid");
  expect(
    picker().getByRole("button", {
      name: "Onett's Lid Art",
      description: "Every 480 min",
    }),
  ).toBeTruthy();
  expect(picker().getByText("1 destination")).toBeTruthy();
  await user.type(search, " nowhere");
  expect(picker().getByText(/No destinations match/)).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("region", { name: "Choose a destination" }),
  ).toBeNull();
  expect(document.activeElement).toBe(add);
  expect(add.getAttribute("aria-expanded")).toBe("false");
  await user.keyboard("{Enter}");
  expect(searchDestinations()).toHaveProperty("value", "");
  await user.click(picker().getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(add);
  expect(onChange).not.toHaveBeenCalled();
  expect(native.invoke).not.toHaveBeenCalled();
});

it("only creates a new recorded draft from the explicit recorded setup", () => {
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={{ ...defaultBssProfile(), automaticNavigation: true }}
      programs={[route("valid")]}
      accountId="account"
      onChange={onChange}
    />,
  );
  openDetails("Recorded routines");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add recorded routine" }));
  const draft = onChange.mock.calls[0][0] as BssProfile;
  expect(draft.automaticNavigation).toBe(true);
  expect(draft.collections?.[0]).toMatchObject({
    name: "Collection 1",
    programId: "",
    enabled: false,
    nextDueAt: 0,
    intervalMinutes: 60,
  });
  expect(draft.collections?.[0].builtin).toBeUndefined();
});

it("offers only this account's single-pass balanced routes and edits a saved routine", () => {
  function Harness() {
    const [saved, setSaved] = useState(profile([job()]));
    return (
      <CollectionRoutes
        profile={saved}
        programs={[
          route("valid"),
          ...gatherRoutes(),
          route("other account", { accountId: "other" }),
          route("unassigned", { accountId: undefined }),
          route("repeated", { loops: 2 }),
          route("fast", { speed: 2 }),
          route("held key", { actions: [{ kind: "keyDown", key: 26 }] }),
          route("unsafe branch", {
            actions: [
              { kind: "ifImage", skipCount: 1 },
              { kind: "keyDown", key: 26 },
              { kind: "keyUp", key: 26 },
            ],
          }),
        ]}
        accountId="account"
        onChange={setSaved}
      />
    );
  }
  render(<Harness />);
  edit();
  const section = routine();
  const select = section.getByLabelText(
    "Recorded hive round trip",
  ) as HTMLSelectElement;
  expect([...select.options].map((option) => option.text)).toEqual([
    "Choose a recorded route",
    "valid",
  ]);
  fireEvent.change(section.getByLabelText("Routine name"), {
    target: { value: "Blue dispenser" },
  });
  fireEvent.change(section.getByLabelText("Category"), {
    target: { value: "buff" },
  });
  fireEvent.click(
    section.getByRole("checkbox", { name: "Enable Blue dispenser" }),
  );
  expect(section.getByText("Timer due")).toBeTruthy();
  expect((section.getByLabelText("Category") as HTMLSelectElement).value).toBe(
    "buff",
  );
  fireEvent.click(
    section.getByRole("button", { name: "Remove Blue dispenser" }),
  );
  expect(screen.getByText(/No collections yet/)).toBeTruthy();
  expect(document.activeElement).toBe(addRoutine());
});

it("limits saved routines and lets an incompatible enabled route be turned off", () => {
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={profile(
        Array.from({ length: 16 }, (_, i) =>
          job({ id: `${i}`, name: `Trip ${i}`, enabled: i === 0 }),
        ),
      )}
      programs={[]}
      accountId="account"
      onChange={onChange}
    />,
  );
  expect(addRoutine()).toHaveProperty("disabled", true);
  const enabled = screen.getByRole("checkbox", {
    name: "Enable Trip 0",
  }) as HTMLInputElement;
  expect(enabled.disabled).toBe(false);
  fireEvent.click(enabled);
  expect(onChange.mock.calls[0][0].collections[0].enabled).toBe(false);
});

it("shows an invalid deadline separately from valid route setup and lets the user clear it", () => {
  const saved = profile([job({ nextDueAt: Number.MAX_SAFE_INTEGER })]);
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={saved}
      programs={[route("valid"), ...gatherRoutes()]}
      accountId="account"
      onChange={onChange}
    />,
  );
  expect(
    (
      screen.getByRole("checkbox", {
        name: "Enable Dispenser trip",
      }) as HTMLInputElement
    ).disabled,
  ).toBe(true);
  expect(routine().getByText("Round trip set")).toBeTruthy();
  expect(routine().getByText("Check interval or date")).toBeTruthy();
  edit();
  expect(screen.getByLabelText("Next eligible time (local)")).toHaveProperty(
    "value",
    "",
  );
  fireEvent.click(screen.getByRole("button", { name: "Make due now" }));
  expect(onChange.mock.calls[0][0].collections[0].nextDueAt).toBe(0);
  expect(
    screen.getByText(/A completed playback advances the cooldown/),
  ).toBeTruthy();
});

it("lists all 31 grouped destinations even before Automatic travel is enabled", () => {
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={profile([job({ programId: "", builtin: "honeydis" })])}
      programs={[]}
      accountId="account"
      onChange={onChange}
    />,
  );
  edit();
  const select = screen.getByLabelText<HTMLSelectElement>("Collection target");
  const groups = Array.from(select.querySelectorAll("optgroup")).map(
    (group) => group.label,
  );
  expect(groups).toEqual([
    "Dispensers",
    "Passes & Quests",
    "Buffs",
    "Memory Match",
    "Beesmas",
    "Miscellaneous",
  ]);
  const optionValues = Array.from(select.options)
    .map((option) => option.value)
    .filter(Boolean);
  expect(optionValues.sort()).toEqual(
    Object.keys(routeCatalog.routes)
      .filter((key) => key.startsWith("collect:"))
      .map((key) => key.replace("collect:", ""))
      .sort(),
  );
  expect(optionValues).toContain("blueberrydis");
  expect(optionValues).toContain("nightmm");
  expect(optionValues).toContain("lidart");
  fireEvent.change(select, { target: { value: "nightmm" } });
  const updated = (onChange.mock.calls[0][0] as BssProfile).collections![0];
  expect(updated).toMatchObject({
    builtin: "nightmm",
    name: "Night Memory Match",
    category: "memoryMatch",
    intervalMinutes: 120,
    programId: "",
  });
});

it("shows the new routine and its destination when adding under the Timer due filter", () => {
  function Harness() {
    const [saved, setSaved] = useState<BssProfile>({
      ...profile([job({ programId: "", builtin: "honeydis", enabled: true })]),
      automaticNavigation: true,
    });
    return (
      <CollectionRoutes
        profile={saved}
        programs={[]}
        accountId="account"
        onChange={setSaved}
      />
    );
  }
  render(<Harness />);
  filter("Show routines", "due");
  chooseDestination("Treat Dispenser");
  const editor = routine("Treat Dispenser");
  expect(editor.getByRole("checkbox", { name: /Enable/ })).toHaveProperty(
    "checked",
    false,
  );
  const select = editor.getByLabelText("Collection target");
  expect(document.activeElement).toBe(select);
  filter("Category filter", "dispenser");
  // Change to another category without hiding the editor.
  fireEvent.change(select, { target: { value: "nightmm" } });
  expect(editor.getByLabelText("Collection target")).toHaveProperty(
    "value",
    "nightmm",
  );
  expect(
    editor.getByText(/Hive → Night Memory Match → return to your hive/),
  ).toBeTruthy();
  expect(editor.queryByText(/\.lua|Route file/)).toBeNull();
  expect(editor.getByLabelText("Minutes between attempts")).toHaveProperty(
    "value",
    "120",
  );
});

it("keeps a retargeted draft visible when a duplicate disables it under Enabled", () => {
  function Harness() {
    const [saved, setSaved] = useState<BssProfile>({
      ...profile([
        job({
          id: "honey",
          name: "Honey Dispenser",
          programId: "",
          builtin: "honeydis",
          enabled: true,
        }),
        job({
          id: "treat",
          name: "Treat Dispenser",
          programId: "",
          builtin: "treatdis",
          enabled: true,
        }),
      ]),
      automaticNavigation: true,
    });
    return (
      <CollectionRoutes
        profile={saved}
        programs={[]}
        accountId="account"
        onChange={setSaved}
      />
    );
  }
  render(<Harness />);
  filter("Show routines", "enabled");
  edit("Treat Dispenser");
  const editor = routine("Treat Dispenser");
  fireEvent.change(editor.getByLabelText("Collection target"), {
    target: { value: "honeydis" },
  });
  expect(screen.getByLabelText("Show routines")).toHaveProperty("value", "all");
  expect(
    editor.getByRole("checkbox", { name: "Enable Honey Dispenser" }),
  ).toHaveProperty("checked", false);
  expect(
    editor.getByText(/Hive → Honey Dispenser → return to your hive/),
  ).toBeTruthy();
});

it("keeps packs collapsed, skips saved targets and fills only the remaining slots", async () => {
  const user = userEvent.setup();
  const deadline = Date.parse("2028-12-09T10:00:00Z");
  function Harness() {
    const [saved, setSaved] = useState({
      ...profile([
        job({
          builtin: "normalmm",
          programId: "",
          enabled: true,
          nextDueAt: deadline,
        }),
        ...Array.from({ length: 13 }, (_, i) =>
          job({ id: `draft-${i}`, name: `Draft ${i}`, programId: "" }),
        ),
      ]),
      automaticNavigation: true,
    } as BssProfile);
    return (
      <CollectionRoutes
        profile={saved}
        programs={[]}
        accountId="account"
        onChange={setSaved}
      />
    );
  }
  render(<Harness />);
  const summary = screen.getByText("Quick packs");
  expect(summary.closest("details")).toHaveProperty("open", false);
  await user.click(summary);
  const pack = screen.getByRole("button", { name: "+ Memory Match" });
  pack.focus();
  await user.keyboard("{Enter}");
  expect(addRoutine()).toHaveProperty("disabled", true);
  expect(pack).toHaveProperty("disabled", true);
  expect(document.activeElement).toBe(summary);
  expect(routine().getByText("Next eligible")).toBeTruthy();
  expect(
    routine()
      .getByText("Next eligible")
      .nextElementSibling?.getAttribute("datetime"),
  ).toBe(new Date(deadline).toISOString());
  expect(routine("Mega Memory Match").getByText("Timer due")).toBeTruthy();
  expect(routine("Night Memory Match").getByText("Timer due")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Memory Match" })).toBeNull();
  expect(
    screen.queryByRole("region", { name: "Winter Memory Match" }),
  ).toBeNull();
  expect(screen.getByText("16 shown · 16/16 slots used")).toBeTruthy();
});

it("opens only one editor and returns keyboard focus to its toggle on Escape or Done", async () => {
  const user = userEvent.setup();
  render(
    <CollectionRoutes
      profile={profile([job(), job({ id: "second", name: "Second trip" })])}
      programs={[route("valid"), ...gatherRoutes()]}
      accountId="account"
      onChange={vi.fn()}
    />,
  );
  const first = routine().getByRole("button", { name: "Edit Dispenser trip" });
  const second = routine("Second trip").getByRole("button", {
    name: "Edit Second trip",
  });
  expect(first.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByLabelText("Routine name")).toBeNull();
  first.focus();
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(
    routine().getByLabelText("Recorded hive round trip"),
  );
  expect(first.getAttribute("aria-expanded")).toBe("true");
  await user.click(second);
  expect(first.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getAllByLabelText("Routine name")).toHaveLength(1);
  expect(document.activeElement).toBe(
    routine("Second trip").getByLabelText("Recorded hive round trip"),
  );
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(second);
  expect(second.getAttribute("aria-expanded")).toBe("false");
  await user.keyboard("{Enter}");
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(second);
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(second);
  expect(second.getAttribute("aria-expanded")).toBe("false");
});

it("filters by the effective timer, shows blocked enabled routines, and crosses the deadline without editing", () => {
  vi.useFakeTimers();
  const now = Date.parse("2026-12-09T10:00:00Z");
  vi.setSystemTime(now);
  const onChange = vi.fn();
  render(
    <CollectionRoutes
      profile={profile([
        job({ enabled: true }),
        job({
          id: "future",
          name: "Later trip",
          enabled: true,
          nextDueAt: now + 60_000,
        }),
        job({
          id: "blocked",
          name: "Blocked trip",
          enabled: true,
          programId: "deleted",
        }),
        job({ id: "off", name: "Off trip" }),
      ])}
      programs={[route("valid"), ...gatherRoutes()]}
      accountId="account"
      onChange={onChange}
    />,
  );
  expect(routine().getByText("Timer due")).toBeTruthy();
  expect(routine("Later trip").getByText("Next eligible")).toBeTruthy();
  expect(routine("Blocked trip").getByText("Needs setup")).toBeTruthy();
  expect(routine("Blocked trip").getByText("Not eligible")).toBeTruthy();
  expect(routine("Off trip").getByText("Off")).toBeTruthy();
  expect(
    screen.getByRole("option", { name: "Needs attention (1)" }),
  ).toBeTruthy();
  filter("Show routines", "attention");
  expect(screen.getByRole("region", { name: "Blocked trip" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Off trip" })).toBeNull();
  filter("Show routines", "off");
  expect(screen.getByRole("region", { name: "Off trip" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Blocked trip" })).toBeNull();
  filter("Category filter", "buff");
  expect(screen.getByText("No collections match these filters.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(document.activeElement).toBe(screen.getByLabelText("Category filter"));
  expect(screen.getByLabelText("Show routines")).toHaveProperty("value", "all");
  filter("Show routines", "enabled");
  expect(screen.getByRole("region", { name: "Blocked trip" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Off trip" })).toBeNull();
  filter("Show routines", "due");
  expect(screen.queryByRole("region", { name: "Blocked trip" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Later trip" })).toBeNull();
  act(() => vi.advanceTimersByTime(60_000));
  expect(routine("Later trip").getByText("Timer due")).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});
