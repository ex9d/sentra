import { expect, it, vi } from "vitest";
import {
  parseBssProfileDraftValue,
  parseBssProfileValue,
  readBssProfileFile,
  serializeBssProfile,
} from "./api";
import { defaultBssProfile, type PlanterSchedule } from "./types";
import { fieldFromProfile } from "./gatherFieldSettings";
import { nextRotationVisit } from "./planterSettings";

const file = (source: string): File =>
  ({ size: new Blob([source]).size, text: async () => source }) as File;
const envelope = (profile: unknown) => ({
  format: "sentra-bss-profile",
  version: 1,
  profile,
});

it("round-trips planter paths, local image references and draft setup", async () => {
  const job = {
    id: "clover-job",
    name: "Paper Planter",
    field: "Clover",
    programId: "place-only",
    builtin: { readyImageId: 10, resultImageId: 11 },
    intervalMinutes: 120,
    nextDueAt: 12345,
    enabled: true,
  };
  const profile = {
    ...defaultBssProfile(),
    automaticNavigation: true,
    planters: [job],
  };
  expect(
    (await readBssProfileFile(file(serializeBssProfile(profile)))).planters,
  ).toEqual([job]);
  const recordedMode = { ...profile, automaticNavigation: false };
  expect(parseBssProfileDraftValue(recordedMode).planters).toEqual([job]);
  expect(() => serializeBssProfile(recordedMode)).toThrow();
  expect(() =>
    serializeBssProfile({ ...profile, planters: [job, { ...job }] }),
  ).toThrow();
  for (const changes of [
    { field: "invalid field" },
    { builtin: { readyImageId: 10, resultImageId: 10 } },
    { builtin: { readyImageId: 0, resultImageId: 11 } },
    { builtin: { readyImageId: 0x100000000, resultImageId: 11 } },
    { builtin: { readyImageId: 10 } },
    { builtin: undefined },
  ]) {
    expect(() =>
      serializeBssProfile({ ...profile, planters: [{ ...job, ...changes }] }),
    ).toThrow();
  }
  const incomplete = {
    ...job,
    enabled: false,
    programId: "",
    builtin: { readyImageId: 10, resultImageId: null },
  };
  const draft = parseBssProfileDraftValue({
    ...profile,
    planters: [incomplete],
  });
  expect(draft.planters[0].builtin?.readyImageId).toBe(10);
  expect(draft.planters[0].builtin?.resultImageId).toBeUndefined();
  expect(() => serializeBssProfile(draft)).not.toThrow();
});

it("round-trips multiple rotation blocks with a legacy interval and rejects invalid layouts", async () => {
  const now = Date.parse("2026-12-07T01:00:00Z");
  const legacy: PlanterSchedule = {
    id: "legacy",
    name: "Old timer",
    field: "Bamboo",
    programId: "",
    enabled: false,
    intervalMinutes: 30,
    nextDueAt: 0,
  };
  const job = (
    id: string,
    lane: 1 | 2 | 3,
    startMinute: number,
    durationMinutes: number,
  ): PlanterSchedule => {
    const rotation = { lane, startMinute, durationMinutes };
    return {
      ...legacy,
      id,
      rotation,
      nextDueAt: nextRotationVisit(rotation, now)!,
    };
  };
  const planters = [
    legacy,
    job("first", 1, 60, 120),
    job("second", 1, 180, 60),
    job("another", 3, 60, 120),
  ];
  const profile = { ...defaultBssProfile(), planters };
  const restored = await readBssProfileFile(file(serializeBssProfile(profile)));
  expect(restored.planters).toEqual(planters);
  expect(
    JSON.parse(serializeBssProfile(profile)).profile.planters[0],
  ).not.toHaveProperty("rotation");
  for (const invalid of [
    [...planters, job("overlap", 1, 120, 120)],
    [...planters, job("fourth-lane", 2, 60, 120)],
    [...planters, { ...job("wrong-date", 1, 240, 60), nextDueAt: 0 }],
    [
      ...planters,
      {
        ...job("wrong-grid", 1, 240, 60),
        rotation: { lane: 1, startMinute: 241, durationMinutes: 60 },
      },
    ],
    Array.from({ length: 13 }, (_, index) =>
      job(`block-${index}`, 1, 15 * index, 15),
    ),
  ]) {
    expect(() =>
      parseBssProfileDraftValue({ ...profile, planters: invalid }),
    ).toThrow();
  }
});

it("keeps incompatible saved routines editable while transfers remain strict", () => {
  const recordedInAuto = {
    ...defaultBssProfile(),
    automaticNavigation: true,
    collections: [
      {
        id: "recorded",
        name: "Recorded trip",
        category: "dispenser" as const,
        programId: "route",
        intervalMinutes: 60,
        nextDueAt: 12345,
        enabled: true,
      },
    ],
  };
  const draft = parseBssProfileDraftValue(recordedInAuto);
  expect(draft.collections).toEqual(recordedInAuto.collections);
  expect(() => parseBssProfileValue(recordedInAuto)).toThrow();
  expect(() => serializeBssProfile(recordedInAuto)).toThrow();
  draft.collections![0].enabled = false;
  expect(() => parseBssProfileValue(draft)).not.toThrow();
  for (const changes of [{ builtin: "unknown" }, { builtin: "clock" }]) {
    expect(() =>
      parseBssProfileDraftValue({
        ...recordedInAuto,
        collections: [{ ...recordedInAuto.collections[0], ...changes }],
      }),
    ).toThrow();
  }
});

it("round-trips builtin attempt timers and rejects incompatible sources or travel modes", async () => {
  const profile = {
    ...defaultBssProfile(),
    automaticNavigation: true,
    collections: [
      {
        id: "builtin",
        name: "Honey Dispenser",
        category: "dispenser" as const,
        builtin: "honeydis" as const,
        programId: "",
        intervalMinutes: 60,
        nextDueAt: 123456,
        enabled: true,
      },
    ],
  };
  const restored = await readBssProfileFile(file(serializeBssProfile(profile)));
  expect(restored.collections).toEqual(profile.collections);
  for (const changes of [
    { builtin: "not_a_builtin" },
    { programId: "recorded" },
    { intervalMinutes: 59 },
  ]) {
    const invalid = {
      ...profile,
      collections: [{ ...profile.collections[0], ...changes }],
    };
    await expect(
      readBssProfileFile(file(JSON.stringify(envelope(invalid)))),
    ).rejects.toThrow();
  }
  const manual = {
    ...profile,
    automaticNavigation: false,
    collections: profile.collections.map((job) => ({ ...job })),
  };
  expect(() => serializeBssProfile(manual)).toThrow();
  manual.collections[0] = { ...manual.collections[0], enabled: false };
  expect(() => serializeBssProfile(manual)).not.toThrow();
  const duplicate = {
    ...profile,
    collections: [
      profile.collections[0],
      { ...profile.collections[0], id: "another" },
    ],
  };
  expect(() => serializeBssProfile(duplicate)).toThrow();
});

it("round-trips gameplay settings and local route references without account metadata", async () => {
  const profile = {
    ...defaultBssProfile(),
    routeProgramId: "outbound-route",
    returnProgramId: "return-route",
    patternWidth: 1.5,
    patternLength: 2,
    patternRotation: 90,
    movement: {
      speedStudsPerSecond: 28,
      keyDelayMs: 60,
      legStuds: 8,
      cookie: "secret-sign-in",
    },
    consumables: [
      {
        id: "rule-one",
        slot: 3,
        intervalSeconds: 300,
        enabled: true,
        accountId: "private-account",
      },
    ],
    planters: [
      {
        id: "planter-one",
        name: "Paper planter",
        field: "Sunflower",
        programId: "planter-route",
        intervalMinutes: 120,
        nextDueAt: 123456,
        enabled: false,
        privateServer: "private-server-address",
      },
    ],
    collections: [
      {
        id: "collect-one",
        name: "Memory Match route",
        category: "memoryMatch" as const,
        programId: "collect-route",
        intervalMinutes: 120,
        nextDueAt: 123456,
        enabled: false,
        accountId: "private-account",
      },
    ],
    accountId: "private-account",
    username: "private-username",
  };
  const source = serializeBssProfile(profile);
  for (const secret of [
    "secret-sign-in",
    "private-account",
    "private-username",
    "private-server-address",
  ])
    expect(source).not.toContain(secret);
  const parsed = JSON.parse(source);
  expect(Object.keys(parsed).sort()).toEqual(["format", "profile", "version"]);
  const restored = await readBssProfileFile(file(source));
  expect(restored.routeProgramId).toBe("outbound-route");
  expect(restored.returnProgramId).toBe("return-route");
  expect(restored.patternWidth).toBe(1.5);
  expect(restored.movement).toEqual({
    speedStudsPerSecond: 28,
    keyDelayMs: 60,
    legStuds: 8,
  });
  expect(restored.consumables?.[0]).not.toHaveProperty("accountId");
  expect(restored.planters[0]).not.toHaveProperty("privateServer");
  expect(restored.collections).toEqual([
    {
      id: "collect-one",
      name: "Memory Match route",
      category: "memoryMatch",
      programId: "collect-route",
      intervalMinutes: 120,
      nextDueAt: 123456,
      enabled: false,
    },
  ]);
});

it("accepts native null references and exports them as absent settings", async () => {
  const native = {
    ...defaultBssProfile(),
    movement: null,
    routeProgramId: null,
    returnProgramId: null,
    backpackTemplateId: null,
    sprinklerSlot: null,
  };
  const restored = await readBssProfileFile(
    file(JSON.stringify(envelope(native))),
  );
  expect(restored.routeProgramId).toBeUndefined();
  expect(restored.movement).toBeUndefined();
  const exported = JSON.parse(serializeBssProfile(restored)).profile;
  expect(exported).not.toHaveProperty("routeProgramId");
  expect(exported).not.toHaveProperty("backpackTemplateId");
  expect(exported.sprinklerSlot).toBeNull();
});

it.each([
  defaultBssProfile(),
  { ...envelope(defaultBssProfile()), format: "other-app-profile" },
  { ...envelope(defaultBssProfile()), version: 2 },
  { ...envelope(defaultBssProfile()), accountId: "not-an-envelope-field" },
  envelope({ ...defaultBssProfile(), gatherSeconds: "300" }),
  envelope({ ...defaultBssProfile(), field: "Unknown field" }),
  envelope({ ...defaultBssProfile(), planters: "not-a-list" }),
  envelope({
    ...defaultBssProfile(),
    movement: { speedStudsPerSecond: 28, keyDelayMs: -1, legStuds: 8 },
  }),
  envelope({
    ...defaultBssProfile(),
    consumables: [
      { id: "rule-one", slot: 99, intervalSeconds: 30, enabled: true },
    ],
  }),
  envelope({
    ...defaultBssProfile(),
    collections: [
      {
        id: "collect-one",
        name: "Collection",
        category: "unknown",
        programId: "",
        intervalMinutes: 120,
        nextDueAt: 0,
        enabled: false,
      },
    ],
  }),
  envelope({
    ...defaultBssProfile(),
    collections: Array.from({ length: 17 }, (_, index) => ({
      id: `collection-${index}`,
      name: "Collection",
      category: "misc",
      programId: "",
      intervalMinutes: 120,
      nextDueAt: 0,
      enabled: false,
    })),
  }),
  envelope({
    ...defaultBssProfile(),
    planters: [
      {
        id: "planter-one",
        name: "Planter",
        field: "Sunflower",
        programId: "",
        intervalMinutes: 120,
        nextDueAt: 8640000000000001,
        enabled: false,
      },
    ],
  }),
  envelope({
    ...defaultBssProfile(),
    collections: [
      {
        id: "collect-one",
        name: "Collection",
        category: "misc",
        programId: "",
        intervalMinutes: 120,
        nextDueAt: 8640000000000001,
        enabled: false,
      },
    ],
  }),
])(
  "rejects an incompatible envelope or malformed gameplay settings %#",
  async (value) => {
    await expect(
      readBssProfileFile(file(JSON.stringify(value))),
    ).rejects.toThrow();
  },
);

it("bounds imported files before reading and rejects oversized decoded content", async () => {
  const text = vi.fn().mockResolvedValue("{}");
  await expect(
    readBssProfileFile({ size: 4 * 1024 * 1024 + 1, text } as unknown as File),
  ).rejects.toThrow("4 MiB");
  expect(text).not.toHaveBeenCalled();
  await expect(
    readBssProfileFile({
      size: 0,
      text: async () => " ".repeat(4 * 1024 * 1024 + 1),
    } as File),
  ).rejects.toThrow("4 MiB");
});

it("reports malformed JSON and refuses to export invalid settings", async () => {
  await expect(readBssProfileFile(file("{broken"))).rejects.toThrow(
    "valid profile JSON",
  );
  expect(() =>
    serializeBssProfile({ ...defaultBssProfile(), gatherSeconds: Number.NaN }),
  ).toThrow("Correct the Gather settings");
});

it("retains ordered field settings and strips private data inside every card", async () => {
  const profile = defaultBssProfile();
  profile.fieldRotation = ["Clover", "Pepper"].map((field, index) => ({
    ...fieldFromProfile(profile, `card-${index}`),
    field,
    gatherSeconds: 100 + index,
    toolClicks: index === 0,
    gatherShiftLock: index === 1,
    fieldPosition: index === 1 ? ("topRight" as const) : undefined,
    fieldOffsetStuds: index === 1 ? 12 : undefined,
    routeProgramId: `out-${index}`,
    returnProgramId: `return-${index}`,
    accountId: "private-card-account",
  }));
  const source = serializeBssProfile(profile);
  expect(source).not.toContain("private-card-account");
  const restored = await readBssProfileFile(file(source));
  expect(restored.fieldRotation?.map(({ field }) => field)).toEqual([
    "Clover",
    "Pepper",
  ]);
  expect(restored.fieldRotation?.[1].gatherSeconds).toBe(101);
  expect(restored.fieldRotation?.[1].returnProgramId).toBe("return-1");
  expect(restored.fieldRotation?.[1]).toMatchObject({
    toolClicks: false,
    gatherShiftLock: true,
    fieldPosition: "topRight",
    fieldOffsetStuds: 12,
  });
  expect(restored.fieldRotation?.[0]).toMatchObject({
    toolClicks: true,
    gatherShiftLock: false,
    fieldPosition: "center",
    fieldOffsetStuds: 8,
  });
  profile.fieldRotation[1].id = profile.fieldRotation[0].id;
  expect(() => serializeBssProfile(profile)).toThrow(
    "Correct the Gather settings",
  );
});

it("never exports a multi-field profile larger than the importer accepts", () => {
  const profile = defaultBssProfile();
  profile.scriptPattern = {
    name: "Large local pattern",
    source: "x".repeat(256 * 1024),
  };
  profile.fieldRotation = Array.from({ length: 16 }, (_, index) =>
    fieldFromProfile(profile, `card-${index}`),
  );
  expect(() => serializeBssProfile(profile)).toThrow("exceeds 4 MiB");
});

it("round-trips field defaults and refuses two defaults for one field", async () => {
  const profile = {
    ...defaultBssProfile(),
    toolClicks: false,
    gatherShiftLock: true,
  };
  profile.fieldDefaults = [
    {
      ...fieldFromProfile(profile, "default"),
      gatherSeconds: 777,
      toolClicks: true,
      gatherShiftLock: false,
      fieldPosition: "bottom",
      fieldOffsetStuds: 2,
    },
  ];
  const restored = await readBssProfileFile(file(serializeBssProfile(profile)));
  expect(restored).toMatchObject({ toolClicks: false, gatherShiftLock: true });
  expect(restored.fieldDefaults?.[0]).toMatchObject({
    gatherSeconds: 777,
    toolClicks: true,
    gatherShiftLock: false,
    fieldPosition: "bottom",
    fieldOffsetStuds: 2,
  });
  expect(restored.fieldDefaults?.[0]).not.toHaveProperty("fieldDefaults");
  profile.fieldDefaults.push({ ...profile.fieldDefaults[0], id: "another" });
  expect(() => serializeBssProfile(profile)).toThrow(
    "Correct the Gather settings",
  );
});

it("defaults old field positions to Center and rejects invalid offsets on transfer", async () => {
  const {
    fieldPosition: _position,
    fieldOffsetStuds: _offset,
    ...legacy
  } = defaultBssProfile();
  const envelope = {
    format: "sentra-bss-profile",
    version: 1,
    profile: legacy,
  };
  const restored = await readBssProfileFile(file(JSON.stringify(envelope)));
  expect(restored).toMatchObject({
    fieldPosition: "center",
    fieldOffsetStuds: 8,
  });
  for (const update of [
    { fieldPosition: "outside" },
    { fieldOffsetStuds: 0 },
    { fieldOffsetStuds: 17 },
    { fieldOffsetStuds: 1.5 },
  ]) {
    const source = JSON.stringify({
      ...envelope,
      profile: { ...legacy, ...update },
    });
    await expect(readBssProfileFile(file(source))).rejects.toThrow(
      "valid Sentra Gather profile",
    );
  }
});
