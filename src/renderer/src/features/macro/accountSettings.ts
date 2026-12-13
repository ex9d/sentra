import type { BssAccountSettings, BssProfile, GatherField } from "./types";

export function readAccountSettings(value: unknown): BssAccountSettings {
  const settings = value as Partial<BssAccountSettings> | null;
  if (
    !settings ||
    typeof settings.moveSpeed !== "number" ||
    !Number.isFinite(settings.moveSpeed) ||
    settings.moveSpeed < 1 ||
    settings.moveSpeed > 200 ||
    !Number.isInteger(settings.keyDelayMs) ||
    settings.keyDelayMs! < 0 ||
    settings.keyDelayMs! > 500 ||
    (settings.sprinklerSlot !== null &&
      (!Number.isInteger(settings.sprinklerSlot) ||
        settings.sprinklerSlot! < 1 ||
        settings.sprinklerSlot! > 9))
  )
    throw new Error(
      "Choose move speed 1–200, key delay 0–500 ms and a sprinkler slot from 1–9 or None.",
    );
  const navigation = settings.navigation;
  if (
    navigation !== undefined &&
    (!navigation ||
      typeof navigation.enabled !== "boolean" ||
      !Number.isInteger(navigation.preferredHiveSlot) ||
      navigation.preferredHiveSlot < 1 ||
      navigation.preferredHiveSlot > 6 ||
      !Number.isInteger(navigation.beeCount) ||
      navigation.beeCount < 1 ||
      navigation.beeCount > 50 ||
      !Number.isInteger(navigation.maxResets) ||
      navigation.maxResets < 1 ||
      navigation.maxResets > 5 ||
      (navigation.moveMethod !== undefined &&
        navigation.moveMethod !== "walk" &&
        navigation.moveMethod !== "cannon") ||
      (navigation.fastPineReturn !== undefined &&
        typeof navigation.fastPineReturn !== "boolean") ||
      (navigation.claimMethod !== undefined &&
        navigation.claimMethod !== "preferredFirst" &&
        navigation.claimMethod !== "firstAvailable"))
  )
    throw new Error(
      "Choose hive slot 1–6, bee count 1–50, recovery attempts 1–5 and Walk or Cannon travel.",
    );
  return {
    moveSpeed: settings.moveSpeed,
    keyDelayMs: settings.keyDelayMs!,
    sprinklerSlot: settings.sprinklerSlot!,
    ...(navigation
      ? {
          navigation: {
            enabled: navigation.enabled,
            preferredHiveSlot: navigation.preferredHiveSlot,
            beeCount: navigation.beeCount,
            maxResets: navigation.maxResets,
            ...(navigation.moveMethod !== undefined
              ? { moveMethod: navigation.moveMethod }
              : {}),
            ...(navigation.fastPineReturn !== undefined
              ? { fastPineReturn: navigation.fastPineReturn }
              : {}),
            ...(navigation.claimMethod !== undefined
              ? { claimMethod: navigation.claimMethod }
              : {}),
          },
        }
      : {}),
  };
}

export function accountSettingsOrUndefined(
  value: unknown,
): BssAccountSettings | undefined {
  try {
    return readAccountSettings(value);
  } catch {
    return undefined;
  }
}

/** Local account calibration wins over imported field/profile calibration. */
export function applyAccountSettings(
  profile: BssProfile,
  settings: BssAccountSettings | undefined,
): BssProfile {
  if (!settings) return profile;
  const apply = <T extends BssProfile | GatherField>(field: T): T => {
    const stored = field.movement?.legStuds;
    const legStuds =
      stored !== undefined
        ? stored
        : field.pattern === "script" || field.pattern === "stationary"
          ? 8
          : (field.moveMs * settings.moveSpeed) / 1000;
    if (
      field.movement?.speedStudsPerSecond === settings.moveSpeed &&
      field.movement.keyDelayMs === settings.keyDelayMs &&
      field.movement.legStuds === legStuds &&
      field.sprinklerSlot === settings.sprinklerSlot
    )
      return field;
    return {
      ...field,
      movement: {
        speedStudsPerSecond: settings.moveSpeed,
        keyDelayMs: settings.keyDelayMs,
        legStuds,
      },
      sprinklerSlot: settings.sprinklerSlot,
    };
  };
  let calibrated = apply(profile);
  const automaticNavigation = settings.navigation?.enabled ?? false;
  if (calibrated.automaticNavigation !== automaticNavigation)
    calibrated = { ...calibrated, automaticNavigation };
  const rotation = profile.fieldRotation?.map(apply);
  const defaults = profile.fieldDefaults?.map(apply);
  const validDistance = (value: number | undefined) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0.25 &&
    value <= 200;
  // Rotation cards are the actual fields; an obsolete top-level mirror must
  // not make their valid geometry look invalid in editors or exports.
  if (
    rotation?.length &&
    !validDistance(calibrated.movement?.legStuds) &&
    rotation.every((field) => validDistance(field.movement?.legStuds))
  ) {
    calibrated = { ...calibrated, movement: rotation[0].movement };
  }
  if (
    calibrated === profile &&
    rotation?.every(
      (field, index) => field === profile.fieldRotation![index],
    ) !== false &&
    defaults?.every(
      (field, index) => field === profile.fieldDefaults![index],
    ) !== false
  )
    return profile;
  return {
    ...calibrated,
    ...(rotation ? { fieldRotation: rotation } : {}),
    ...(defaults ? { fieldDefaults: defaults } : {}),
  };
}
