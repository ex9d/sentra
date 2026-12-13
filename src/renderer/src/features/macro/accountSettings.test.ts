import { expect, it } from "vitest";
import { applyAccountSettings, readAccountSettings } from "./accountSettings";
import { fieldFromProfile } from "./gatherFieldSettings";
import { defaultBssProfile } from "./types";

const settings = { moveSpeed: 24, keyDelayMs: 70, sprinklerSlot: 3 };

it("overrides account calibration on every field and saved default without replacing distances or draft settings", () => {
  const base = {
    ...defaultBssProfile(),
    movement: { speedStudsPerSecond: 99, keyDelayMs: 10, legStuds: 7 },
    sprinklerSlot: 9,
  };
  const profile = {
    ...base,
    fieldRotation: [
      fieldFromProfile(base, "one"),
      { ...fieldFromProfile(base, "two"), field: "Rose" },
    ],
    fieldDefaults: [fieldFromProfile(base, "default")],
  };
  const original = structuredClone(profile);
  const result = applyAccountSettings(profile, settings);
  for (const field of [
    result,
    ...result.fieldRotation!,
    ...result.fieldDefaults!,
  ]) {
    expect(field.movement).toEqual({
      speedStudsPerSecond: 24,
      keyDelayMs: 70,
      legStuds: 7,
    });
    expect(field.sprinklerSlot).toBe(3);
  }
  expect(result.fieldRotation![1].field).toBe("Rose");
  expect(profile).toEqual(original);
  expect(applyAccountSettings(result, settings)).toBe(result);
});

it("converts legacy timing without hiding out-of-range distances that need correction", () => {
  for (const [moveMs, moveSpeed, expected] of [
    [500, 24, 12],
    [50, 1, 0.05],
    [10000, 200, 2000],
  ]) {
    expect(
      applyAccountSettings(
        { ...defaultBssProfile(), moveMs },
        { ...settings, moveSpeed },
      ).movement?.legStuds,
    ).toBe(expected);
  }
  const invalid = {
    ...defaultBssProfile(),
    movement: { speedStudsPerSecond: 10, keyDelayMs: 50, legStuds: 0 },
  };
  expect(applyAccountSettings(invalid, settings).movement?.legStuds).toBe(0);
});

it("does not reinterpret unused raw timing as distance for Lua or stationary patterns", () => {
  for (const pattern of ["script", "stationary"] as const) {
    const profile = { ...defaultBssProfile(), pattern, moveMs: 10000 };
    expect(
      applyAccountSettings(profile, { ...settings, moveSpeed: 200 }).movement
        ?.legStuds,
    ).toBe(8);
  }
});

it("never invents setup from an imported profile or missing account record", () => {
  const profile = defaultBssProfile();
  expect(applyAccountSettings(profile, undefined)).toBe(profile);
  for (const invalid of [
    undefined,
    {},
    { ...settings, moveSpeed: 0 },
    { ...settings, moveSpeed: Infinity },
    { ...settings, keyDelayMs: 1.5 },
    { ...settings, sprinklerSlot: 10 },
  ]) {
    expect(() => readAccountSettings(invalid)).toThrow();
  }
  expect(readAccountSettings({ ...settings, sprinklerSlot: null })).toEqual({
    ...settings,
    sprinklerSlot: null,
  });
});

it("repairs an unused invalid top-level mirror from valid rotation geometry", () => {
  const base = defaultBssProfile();
  const card = fieldFromProfile(
    {
      ...base,
      movement: { speedStudsPerSecond: 99, keyDelayMs: 50, legStuds: 9 },
    },
    "one",
  );
  const result = applyAccountSettings(
    { ...base, moveMs: 10000, fieldRotation: [card] },
    settings,
  );
  expect(result.movement?.legStuds).toBe(9);
  expect(result.fieldRotation![0].movement?.legStuds).toBe(9);
});

it("keeps navigation account-owned and strips it from transferable field settings", () => {
  const navigation = {
    enabled: true,
    preferredHiveSlot: 4,
    beeCount: 35,
    maxResets: 3,
  };
  expect(readAccountSettings({ ...settings, navigation })).toEqual({
    ...settings,
    navigation,
  });
  const imported = {
    ...defaultBssProfile(),
    automaticNavigation: true,
    routeProgramId: "saved-out",
    returnProgramId: "saved-home",
  };
  const legacy = applyAccountSettings(imported, settings);
  expect(legacy.automaticNavigation).toBe(false);
  const automatic = applyAccountSettings(imported, { ...settings, navigation });
  expect(automatic.automaticNavigation).toBe(true);
  expect(automatic.routeProgramId).toBe("saved-out");
  expect(automatic.returnProgramId).toBe("saved-home");
  expect(fieldFromProfile(automatic, "field")).not.toHaveProperty(
    "automaticNavigation",
  );
  expect(applyAccountSettings(automatic, { ...settings, navigation })).toBe(
    automatic,
  );
});

it("rejects malformed or out-of-range navigation settings", () => {
  const navigation = {
    enabled: true,
    preferredHiveSlot: 1,
    beeCount: 25,
    maxResets: 5,
  };
  for (const invalid of [
    null,
    {},
    { ...navigation, enabled: "true" },
    { ...navigation, preferredHiveSlot: 7 },
    { ...navigation, beeCount: 0 },
    { ...navigation, beeCount: 51 },
    { ...navigation, maxResets: 6 },
  ]) {
    expect(() =>
      readAccountSettings({ ...settings, navigation: invalid }),
    ).toThrow();
  }
});

it("retains account-owned travel choices and rejects unknown travel values", () => {
  const navigation = {
    enabled: true,
    preferredHiveSlot: 3,
    beeCount: 35,
    maxResets: 5,
    moveMethod: "cannon" as const,
    fastPineReturn: true,
  };
  const saved = readAccountSettings({ ...settings, navigation });
  expect(saved.navigation).toEqual(navigation);
  for (const changes of [
    { moveMethod: "teleport" },
    { moveMethod: null },
    { fastPineReturn: "true" },
    { fastPineReturn: null },
  ]) {
    expect(() =>
      readAccountSettings({
        ...settings,
        navigation: { ...navigation, ...changes },
      }),
    ).toThrow();
  }
  const profile = applyAccountSettings(defaultBssProfile(), saved);
  expect(saved.navigation).toEqual(navigation);
  const exported = fieldFromProfile(profile, "field");
  expect(exported).not.toHaveProperty("moveMethod");
  expect(exported).not.toHaveProperty("fastPineReturn");
});
