import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PresetLibrary from "./PresetLibrary";
import * as presetApi from "./api";
import { defaultBssProfile, type BssProfile } from "./types";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: native.invoke }));

const updatedAt = 1700000000000;
const presets = [
  { id: "pine-preset", name: "Pine route", updatedAt },
  { id: "clover-preset", name: "Clover route", updatedAt },
];
const secondAccountPresets = [
  { id: "second-account-preset", name: "Second account setup", updatedAt },
];
const draft = (): BssProfile => ({
  ...defaultBssProfile(),
  field: "Cactus",
  rows: 6,
});
function props() {
  return {
    profile: defaultBssProfile(),
    accountId: "account-one",
    disabled: false,
    onImported: vi.fn(),
    onError: vi.fn(),
    onNotice: vi.fn(),
    onWorkingChange: vi.fn(),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const calls = (action: string) =>
  native.invoke.mock.calls.filter(([, args]) => args.action === action);
const select = (id = "pine-preset") =>
  fireEvent.change(screen.getByLabelText("Saved Macro preset"), {
    target: { value: id },
  });
async function ready() {
  await screen.findByRole("option", { name: "Pine route" });
}
const mutatingActions = () =>
  native.invoke.mock.calls
    .map(([, args]) => args.action)
    .filter((action) => action !== "listPresets");

beforeEach(() => {
  native.invoke.mockReset().mockImplementation(async (_command, args) => {
    if (args.action === "listPresets")
      return args.accountId === "account-two"
        ? structuredClone(secondAccountPresets)
        : structuredClone(presets);
    if (args.action === "loadPreset") return draft();
    if (
      args.action === "savePreset" ||
      args.action === "renamePreset" ||
      args.action === "duplicatePreset"
    )
      return {
        id:
          args.action === "duplicatePreset"
            ? "duplicated-preset"
            : (args.program.id ?? "new-preset"),
        name: args.program.name,
        updatedAt: updatedAt + 1000,
      };
    if (args.action === "deletePreset") return null;
    if (args.action === "exportPreset") return savedPresetProfile();
    throw new Error(`Unexpected native action: ${args.action}`);
  });
});
afterEach(cleanup);

it("reads account-scoped metadata without loading a draft or starting a macro", async () => {
  const callbacks = props();
  render(<PresetLibrary {...callbacks} />);
  await ready();
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("macro_command", {
    action: "listPresets",
    accountId: "account-one",
  });
  expect(
    (screen.getByLabelText("Saved Macro preset") as HTMLSelectElement).value,
  ).toBe("");
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(
    callbacks.onWorkingChange.mock.calls.some(([working]) => working),
  ).toBe(false);
  expect(mutatingActions()).toEqual([]);
});

it("saves a new named snapshot and reports working until native persistence completes", async () => {
  const callbacks = props();
  const expected = structuredClone(callbacks.profile);
  const saved = deferred<(typeof presets)[number]>();
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "savePreset" ? saved.promise : original(command, args),
  );
  render(<PresetLibrary {...callbacks} />);
  await ready();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "  New setup  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save new preset" }));
  await waitFor(() => expect(calls("savePreset")).toHaveLength(1));
  callbacks.profile.field = "Rose";
  expect(calls("savePreset")[0]).toEqual([
    "macro_command",
    {
      action: "savePreset",
      accountId: "account-one",
      program: { name: "New setup" },
      profile: expected,
    },
  ]);
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  await act(async () =>
    saved.resolve({
      id: "new-preset",
      name: "New setup",
      updatedAt: updatedAt + 1000,
    }),
  );
  expect(screen.getByRole("option", { name: "New setup" })).toBeTruthy();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
  expect(callbacks.onNotice).toHaveBeenCalled();
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(mutatingActions()).toEqual(["savePreset"]);
});

it("updates the selected preset without borrowing a different name or saving the active profile", async () => {
  const callbacks = props();
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "Separate new setup" },
  });
  fireEvent.change(screen.getByLabelText("Selected preset name"), {
    target: { value: "Uncommitted rename" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Update selected preset" }),
  );
  await waitFor(() => expect(callbacks.onNotice).toHaveBeenCalled());
  expect(calls("savePreset")[0]).toEqual([
    "macro_command",
    {
      action: "savePreset",
      accountId: "account-one",
      program: { id: "pine-preset", name: "Pine route" },
      profile: callbacks.profile,
    },
  ]);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(mutatingActions()).toEqual(["savePreset"]);
});

it("renames only the selected preset metadata", async () => {
  const callbacks = props();
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.change(screen.getByLabelText("Selected preset name"), {
    target: { value: "  Evening setup  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Rename preset" }));
  await screen.findByRole("option", { name: "Evening setup" });
  expect(calls("renamePreset")[0]).toEqual([
    "macro_command",
    {
      action: "renamePreset",
      accountId: "account-one",
      program: { id: "pine-preset", name: "Evening setup" },
    },
  ]);
  expect(screen.queryByRole("option", { name: "Pine route" })).toBeNull();
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(mutatingActions()).toEqual(["renamePreset"]);
});

it("deletes the selected preset while preserving other templates and the settings draft", async () => {
  const callbacks = props();
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.click(screen.getByRole("button", { name: "Delete preset" }));
  await waitFor(() =>
    expect(screen.queryByRole("option", { name: "Pine route" })).toBeNull(),
  );
  expect(calls("deletePreset")[0]).toEqual([
    "macro_command",
    {
      action: "deletePreset",
      accountId: "account-one",
      program: { id: "pine-preset" },
    },
  ]);
  expect(screen.getByRole("option", { name: "Clover route" })).toBeTruthy();
  expect(
    (screen.getByLabelText("Saved Macro preset") as HTMLSelectElement).value,
  ).toBe("");
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(mutatingActions()).toEqual(["deletePreset"]);
});

it("loads a returned draft only after explicit selection and never saves or starts it", async () => {
  const callbacks = props();
  const loaded = deferred<BssProfile>();
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "loadPreset" ? loaded.promise : original(command, args),
  );
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  expect(calls("loadPreset")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Load into settings" }));
  await waitFor(() => expect(calls("loadPreset")).toHaveLength(1));
  expect(calls("loadPreset")[0]).toEqual([
    "macro_command",
    {
      action: "loadPreset",
      accountId: "account-one",
      program: { id: "pine-preset" },
    },
  ]);
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  const returned = draft();
  await act(async () => loaded.resolve(returned));
  expect(callbacks.onImported).toHaveBeenCalledExactlyOnceWith(returned);
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
  expect(callbacks.onNotice).toHaveBeenCalled();
  expect(mutatingActions()).toEqual(["loadPreset"]);
});

it("leaves the current draft untouched when native loading rejects an active macro", async () => {
  const callbacks = props();
  const original = native.invoke.getMockImplementation()!;
  const failure = new Error("Stop all active macros before loading a preset");
  native.invoke.mockImplementation((command, args) =>
    args.action === "loadPreset"
      ? Promise.reject(failure)
      : original(command, args),
  );
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.click(screen.getByRole("button", { name: "Load into settings" }));
  await waitFor(() => expect(callbacks.onError).toHaveBeenCalledWith(failure));
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.profile).toEqual(defaultBssProfile());
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("does not replace another account's list when an earlier metadata request arrives late", async () => {
  const callbacks = props();
  const oldList = deferred<typeof presets>();
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "listPresets" && args.accountId === "account-one"
      ? oldList.promise
      : original(command, args),
  );
  const view = render(<PresetLibrary {...callbacks} />);
  view.rerender(<PresetLibrary {...callbacks} accountId="account-two" />);
  await screen.findByRole("option", { name: "Second account setup" });
  await act(async () => oldList.resolve(presets));
  expect(
    screen.getByRole("option", { name: "Second account setup" }),
  ).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Pine route" })).toBeNull();
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it("keeps a pending load busy across account changes and discards its old draft and notice", async () => {
  const callbacks = props();
  const loaded = deferred<BssProfile>();
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "loadPreset" ? loaded.promise : original(command, args),
  );
  const view = render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.click(screen.getByRole("button", { name: "Load into settings" }));
  await waitFor(() => expect(calls("loadPreset")).toHaveLength(1));
  view.rerender(
    <PresetLibrary
      {...callbacks}
      accountId="account-two"
      profile={{ ...callbacks.profile, field: "Clover" }}
    />,
  );
  await screen.findByRole("option", { name: "Second account setup" });
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  await act(async () => loaded.resolve(draft()));
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("refreshes metadata when returning to an account before its earlier save commits", async () => {
  const callbacks = props();
  const saved = deferred<(typeof presets)[number]>();
  let currentAccountPresets = structuredClone(presets);
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) => {
    if (args.action === "savePreset") return saved.promise;
    if (args.action === "listPresets" && args.accountId === "account-one")
      return Promise.resolve(structuredClone(currentAccountPresets));
    return original(command, args);
  });
  const view = render(<PresetLibrary {...callbacks} />);
  await ready();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "Fresh setup" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save new preset" }));
  await waitFor(() => expect(calls("savePreset")).toHaveLength(1));
  view.rerender(<PresetLibrary {...callbacks} accountId="account-two" />);
  await screen.findByRole("option", { name: "Second account setup" });
  view.rerender(<PresetLibrary {...callbacks} />);
  await ready();
  expect(screen.queryByRole("option", { name: "Fresh setup" })).toBeNull();
  const committed = {
    id: "fresh-preset",
    name: "Fresh setup",
    updatedAt: updatedAt + 1000,
  };
  currentAccountPresets = [...presets, committed];
  await act(async () => saved.resolve(committed));
  await screen.findByRole("option", { name: "Fresh setup" });
  expect(
    (screen.getByLabelText("Saved Macro preset") as HTMLSelectElement).value,
  ).toBe("");
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
  expect(
    calls("listPresets").filter(([, args]) => args.accountId === "account-one"),
  ).toHaveLength(3);
});

it("does not overwrite settings edited while a preset load is pending", async () => {
  const callbacks = props();
  const loaded = deferred<BssProfile>();
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "loadPreset" ? loaded.promise : original(command, args),
  );
  const view = render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.click(screen.getByRole("button", { name: "Load into settings" }));
  await waitFor(() => expect(calls("loadPreset")).toHaveLength(1));
  view.rerender(
    <PresetLibrary
      {...callbacks}
      profile={{ ...callbacks.profile, field: "Rose" }}
    />,
  );
  await act(async () => loaded.resolve(draft()));
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("drops pending errors and draft callbacks after unmount", async () => {
  const callbacks = props();
  const loaded = deferred<BssProfile>();
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "loadPreset" ? loaded.promise : original(command, args),
  );
  const view = render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.click(screen.getByRole("button", { name: "Load into settings" }));
  await waitFor(() => expect(calls("loadPreset")).toHaveLength(1));
  view.unmount();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
  await act(async () => loaded.reject(new Error("Late native failure")));
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it("blocks native changes when controls are disabled or no account is selected", async () => {
  const callbacks = props();
  const view = render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "Another setup" },
  });
  view.rerender(<PresetLibrary {...callbacks} disabled />);
  for (const button of screen.getAllByRole("button")) {
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
  }
  expect(mutatingActions()).toEqual([]);
  const count = native.invoke.mock.calls.length;
  view.rerender(<PresetLibrary {...callbacks} accountId="" />);
  await act(async () => {});
  expect(native.invoke).toHaveBeenCalledTimes(count);
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "No account" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save new preset" }));
  expect(mutatingActions()).toEqual([]);
  expect(callbacks.onImported).not.toHaveBeenCalled();
});

function savedPresetProfile(): BssProfile {
  return {
    ...defaultBssProfile(),
    field: "Clover",
    planters: [
      {
        id: "saved-planter",
        name: "Paper planter",
        field: "Clover",
        programId: "saved-planter-route",
        intervalMinutes: 120,
        nextDueAt: 123456,
        enabled: false,
      },
    ],
    collections: [
      {
        id: "saved-collection",
        name: "Dispenser",
        category: "dispenser",
        programId: "saved-collection-route",
        intervalMinutes: 60,
        nextDueAt: 789012,
        enabled: false,
      },
    ],
  };
}

function presetFile(source: string | Promise<string>, size = 100): File {
  return { name: "profile.json", size, text: async () => source } as File;
}

function choosePresetFile(file: File) {
  fireEvent.change(screen.getByLabelText("Import preset profile file"), {
    target: { files: [file] },
  });
}

it("duplicates the selected saved preset without sending the current settings draft", async () => {
  const callbacks = props();
  callbacks.profile = { ...draft(), field: "Rose" };
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "  Saved copy  " },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Duplicate saved preset" }),
  );
  await screen.findByRole("option", { name: "Saved copy" });
  expect(calls("duplicatePreset")[0]).toEqual([
    "macro_command",
    {
      action: "duplicatePreset",
      accountId: "account-one",
      program: { id: "pine-preset", name: "Saved copy" },
    },
  ]);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
  expect(mutatingActions()).toEqual(["duplicatePreset"]);
});

it("imports the parsed file under its captured name without replacing or saving the active draft", async () => {
  const callbacks = props();
  callbacks.profile = draft();
  const imported = savedPresetProfile();
  const source = presetApi.serializeBssProfile(imported);
  const expected = await presetApi.readBssProfileFile(presetFile(source));
  const reading = deferred<string>();
  render(<PresetLibrary {...callbacks} />);
  await ready();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "  Imported setup  " },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Import file as preset" }),
  );
  choosePresetFile(presetFile(reading.promise));
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "Later name" },
  });
  await act(async () => reading.resolve(source));
  await screen.findByRole("option", { name: "Imported setup" });
  expect(calls("savePreset")[0]).toEqual([
    "macro_command",
    {
      action: "savePreset",
      accountId: "account-one",
      program: { name: "Imported setup" },
      profile: expected,
    },
  ]);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.profile).toEqual(draft());
  expect(mutatingActions()).toEqual(["savePreset"]);
});

it("rejects invalid JSON, unsupported versions and oversized files before saving any preset", async () => {
  const callbacks = props();
  const invalidVersion = JSON.parse(
    presetApi.serializeBssProfile(defaultBssProfile()),
  );
  invalidVersion.version = 2;
  const oversizedRead = vi.fn().mockResolvedValue("{}");
  const files = [
    presetFile("not valid JSON"),
    presetFile(JSON.stringify(invalidVersion)),
    {
      name: "large.json",
      size: 4 * 1024 * 1024 + 1,
      text: oversizedRead,
    } as unknown as File,
  ];
  render(<PresetLibrary {...callbacks} />);
  await ready();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "Invalid import" },
  });
  for (const [index, file] of files.entries()) {
    choosePresetFile(file);
    await waitFor(() =>
      expect(callbacks.onError).toHaveBeenCalledTimes(index + 1),
    );
    await waitFor(() =>
      expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false),
    );
  }
  expect(oversizedRead).not.toHaveBeenCalled();
  expect(mutatingActions()).toEqual([]);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
});

it("does not save a file after account change, disabling or unmount while it is still being read", async () => {
  const source = presetApi.serializeBssProfile(savedPresetProfile());
  for (const interruption of ["account", "disabled", "unmount"] as const) {
    const callbacks = props();
    const reading = deferred<string>();
    const view = render(<PresetLibrary {...callbacks} />);
    await ready();
    fireEvent.change(screen.getByLabelText("New preset name"), {
      target: { value: "Cancelled import" },
    });
    choosePresetFile(presetFile(reading.promise));
    expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
    if (interruption === "account") {
      view.rerender(<PresetLibrary {...callbacks} accountId="account-two" />);
      await screen.findByRole("option", { name: "Second account setup" });
    } else if (interruption === "disabled") {
      view.rerender(<PresetLibrary {...callbacks} disabled />);
    } else view.unmount();
    await act(async () => reading.resolve(source));
    expect(calls("savePreset")).toHaveLength(0);
    expect(callbacks.onImported).not.toHaveBeenCalled();
    expect(callbacks.onNotice).not.toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
    cleanup();
  }
});

it("exports exact saved preset data and cooldowns instead of loading or merging the current draft", async () => {
  const callbacks = props();
  const saved = savedPresetProfile();
  callbacks.profile = {
    ...draft(),
    planters: saved.planters.map((planter) => ({
      ...planter,
      nextDueAt: 9999999,
    })),
    collections: saved.collections?.map((collection) => ({
      ...collection,
      nextDueAt: 8888888,
    })),
  };
  const downloaded = vi
    .spyOn(presetApi, "downloadBssProfile")
    .mockImplementation(() => {});
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "exportPreset"
      ? Promise.resolve(saved)
      : original(command, args),
  );
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.click(screen.getByRole("button", { name: "Export saved preset" }));
  await waitFor(() =>
    expect(downloaded).toHaveBeenCalledExactlyOnceWith(saved),
  );
  expect(calls("exportPreset")[0]).toEqual([
    "macro_command",
    {
      action: "exportPreset",
      accountId: "account-one",
      program: { id: "pine-preset" },
    },
  ]);
  expect(downloaded.mock.calls[0][0].planters[0].nextDueAt).toBe(123456);
  expect(downloaded.mock.calls[0][0].collections?.[0].nextDueAt).toBe(789012);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(mutatingActions()).toEqual(["exportPreset"]);
});

it("never downloads an old account's export after switching accounts before its response", async () => {
  const callbacks = props();
  const exported = deferred<BssProfile>();
  const downloaded = vi
    .spyOn(presetApi, "downloadBssProfile")
    .mockImplementation(() => {});
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "exportPreset" ? exported.promise : original(command, args),
  );
  const view = render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.click(screen.getByRole("button", { name: "Export saved preset" }));
  await waitFor(() => expect(calls("exportPreset")).toHaveLength(1));
  view.rerender(<PresetLibrary {...callbacks} accountId="account-two" />);
  await screen.findByRole("option", { name: "Second account setup" });
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  await act(async () => exported.resolve(savedPresetProfile()));
  expect(downloaded).not.toHaveBeenCalled();
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("blocks creation at twelve saved presets while leaving selected-preset operations available", async () => {
  const callbacks = props();
  const full = [
    presets[0],
    ...Array.from({ length: 11 }, (_, index) => ({
      id: `other-${index}`,
      name: `Other setup ${index}`,
      updatedAt,
    })),
  ];
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "listPresets"
      ? Promise.resolve(full)
      : original(command, args),
  );
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "Thirteenth setup" },
  });
  fireEvent.change(screen.getByLabelText("Selected preset name"), {
    target: { value: "Renamed existing setup" },
  });
  for (const name of [
    "Save new preset",
    "Duplicate saved preset",
    "Import file as preset",
  ]) {
    const button = screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  for (const name of [
    "Update selected preset",
    "Rename preset",
    "Delete preset",
    "Load into settings",
    "Export saved preset",
  ])
    expect(
      (screen.getByRole("button", { name }) as HTMLButtonElement).disabled,
    ).toBe(false);
  expect(mutatingActions()).toEqual([]);
});

it("keeps duplicate operations exclusive until the saved copy has finished", async () => {
  const callbacks = props();
  const copied = deferred<(typeof presets)[number]>();
  const original = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation((command, args) =>
    args.action === "duplicatePreset"
      ? copied.promise
      : original(command, args),
  );
  render(<PresetLibrary {...callbacks} />);
  await ready();
  select();
  fireEvent.change(screen.getByLabelText("New preset name"), {
    target: { value: "Copy in progress" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Duplicate saved preset" }),
  );
  await waitFor(() => expect(calls("duplicatePreset")).toHaveLength(1));
  for (const name of [
    "Export saved preset",
    "Delete preset",
    "Load into settings",
    "Import file as preset",
    "Save new preset",
  ])
    fireEvent.click(screen.getByRole("button", { name }));
  expect(mutatingActions()).toEqual(["duplicatePreset"]);
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  await act(async () =>
    copied.resolve({
      id: "copied-preset",
      name: "Copy in progress",
      updatedAt: updatedAt + 1000,
    }),
  );
  expect(screen.getByRole("option", { name: "Copy in progress" })).toBeTruthy();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});
