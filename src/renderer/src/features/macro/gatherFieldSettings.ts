import {
  BSS_FIELDS,
  FIELD_OFFSET_STUDS,
  type BssProfile,
  type GatherField,
} from "./types";

export const MAX_GATHER_FIELDS = 16;
export const LEGACY_GATHER_FIELD = "legacy-field";

function splitGatherProfile({
  loops,
  planters,
  collections,
  fieldRotation,
  fieldDefaults,
  jobPriority,
  automaticNavigation,
  ...settings
}: BssProfile) {
  return {
    shared: {
      loops,
      planters,
      collections,
      fieldRotation,
      fieldDefaults,
      jobPriority,
      automaticNavigation,
    },
    settings,
  };
}

export function fieldFromProfile(profile: BssProfile, id: string): GatherField {
  const { settings } = splitGatherProfile(profile);
  return structuredClone({ ...settings, id });
}

export function profileForGatherField(
  profile: BssProfile,
  { id: _id, ...settings }: GatherField,
): BssProfile {
  // An absent card setting uses its own default, never the legacy field's value.
  return { ...settings, ...splitGatherProfile(profile).shared };
}

export function profileFields(profile: BssProfile): GatherField[] {
  return profile.fieldRotation?.length
    ? profile.fieldRotation
    : [fieldFromProfile(profile, LEGACY_GATHER_FIELD)];
}

export function updateGatherField(
  profile: BssProfile,
  selectedId: string,
  edited: BssProfile,
): BssProfile {
  if (!profile.fieldRotation?.length) return edited;
  return {
    ...profile,
    loops: edited.loops,
    planters: edited.planters,
    collections: edited.collections,
    jobPriority: edited.jobPriority,
    fieldRotation: profile.fieldRotation.map((field) =>
      field.id === selectedId ? fieldFromProfile(edited, selectedId) : field,
    ),
  };
}

export function addGatherField(
  profile: BssProfile,
  selectedId: string,
  duplicate = false,
  fieldName?: (typeof BSS_FIELDS)[number],
): { profile: BssProfile; selectedId: string } | null {
  const current = profileFields(profile);
  if (current.length >= MAX_GATHER_FIELDS) return null;
  const fields = profile.fieldRotation?.length
    ? current
    : [fieldFromProfile(profile, crypto.randomUUID())];
  const selected =
    current.find((field) => field.id === selectedId) ?? current[0];
  const next = structuredClone({ ...selected, id: crypto.randomUUID() });
  if (!duplicate) {
    next.field =
      fieldName ??
      BSS_FIELDS.find(
        (name) => !fields.some((field) => field.field === name),
      ) ??
      selected.field;
    delete next.routeProgramId;
    delete next.returnProgramId;
    // A different field has a different arrival anchor. Opt in again unless
    // a saved default for that field supplies its own position.
    next.fieldPosition = "center";
    next.fieldOffsetStuds = FIELD_OFFSET_STUDS.default;
  }
  const defaults =
    !duplicate &&
    profile.fieldDefaults?.find((field) => field.field === next.field);
  const added = defaults ? structuredClone({ ...defaults, id: next.id }) : next;
  return {
    profile: { ...profile, fieldRotation: [...fields, added] },
    selectedId: next.id,
  };
}

export function saveGatherDefault(
  profile: BssProfile,
  field: GatherField,
): BssProfile {
  return {
    ...profile,
    fieldDefaults: [
      ...(profile.fieldDefaults ?? []).filter(
        (item) => item.field !== field.field,
      ),
      structuredClone({ ...field, id: crypto.randomUUID() }),
    ],
  };
}

export function replaceGatherField(
  profile: BssProfile,
  id: string,
  field: GatherField,
): BssProfile {
  if (!profile.fieldRotation?.length)
    return profileForGatherField(profile, structuredClone(field));
  return {
    ...profile,
    fieldRotation: profile.fieldRotation.map((item) =>
      item.id === id ? structuredClone({ ...field, id }) : item,
    ),
  };
}

export function reorderGatherField(
  profile: BssProfile,
  sourceId: string,
  targetId: string,
): BssProfile {
  const fields = profile.fieldRotation;
  if (!fields?.length || sourceId === targetId) return profile;
  const source = fields.findIndex((field) => field.id === sourceId);
  const target = fields.findIndex((field) => field.id === targetId);
  if (source < 0 || target < 0) return profile;
  const next = [...fields];
  const [field] = next.splice(source, 1);
  next.splice(target, 0, field);
  return { ...profile, fieldRotation: next };
}
