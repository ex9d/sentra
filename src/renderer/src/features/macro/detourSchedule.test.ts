import { expect, it } from "vitest";
import { previewDetours } from "./detourSchedule";
import { fieldFromProfile } from "./gatherFieldSettings";
import {
  defaultBssProfile,
  type BssProfile,
  type CollectionSchedule,
  type ImageTemplate,
  type MacroProgram,
  type PlanterSchedule,
} from "./types";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const MIN = 60_000;
const planter = (changes: Partial<PlanterSchedule> = {}): PlanterSchedule => ({
  id: "paper",
  name: "Paper Planter",
  field: "Clover",
  programId: "",
  builtin: { readyImageId: 1, resultImageId: 2 },
  enabled: true,
  intervalMinutes: 120,
  nextDueAt: NOW,
  ...changes,
});
const collection = (
  changes: Partial<CollectionSchedule> = {},
): CollectionSchedule => ({
  id: "honey",
  name: "Honey Dispenser",
  category: "dispenser",
  builtin: "honeydis",
  programId: "",
  intervalMinutes: 60,
  enabled: true,
  nextDueAt: NOW,
  ...changes,
});
const templates: ImageTemplate[] = [1, 2].map((id) => ({
  id,
  name: `Crop ${id}`,
  x: 2,
  y: 2,
  width: 80,
  height: 40,
  bgra: "",
}));
const scenario = (
  planters: PlanterSchedule[],
  collections: CollectionSchedule[],
  options: Partial<Parameters<typeof previewDetours>[0]> = {},
) =>
  previewDetours({
    profile: { ...defaultBssProfile(), planters, collections },
    programs: [],
    templates,
    accountId: "local",
    automatic: true,
    at: NOW,
    ...options,
  });

it("uses each kind's oldest due job, favors Planters on cross-kind ties, and honors explicit priority", () => {
  const planters = [planter({ id: "z" }), planter({ id: "a", name: "Petal" })];
  const collections = [
    collection({ id: "b", builtin: "clock" }),
    collection({ id: "a" }),
  ];
  expect(scenario(planters, collections)).toMatchObject({
    candidate: { kind: "planter", id: "a" },
    reason: "Planters win ties between Planters and Collections.",
    comparisons: [
      { order: "earliestDue", candidate: { kind: "planter", id: "a" } },
      { order: "plantersFirst", candidate: { kind: "planter", id: "a" } },
      { order: "collectionsFirst", candidate: { kind: "collection", id: "a" } },
    ],
  });
  expect(
    scenario(planters, collections, { order: "collectionsFirst" }).candidate,
  ).toMatchObject({ kind: "collection", id: "a" });

  const older = [collection({ nextDueAt: NOW - 1 })];
  expect(scenario(planters, older).candidate?.kind).toBe("collection");
  expect(
    scenario(planters, older, { order: "plantersFirst" }).candidate?.kind,
  ).toBe("planter");
});

it("uses native UTF-8 ordering rather than display names or UTF-16 ordering", () => {
  const astral = planter({ id: "\u{10000}", name: "A first alphabetically" });
  const bmp = planter({ id: "\uE000", name: "B second alphabetically" });
  expect(scenario([astral, bmp], []).candidate?.id).toBe(bmp.id);
});

it("forecasts inclusively at the deadline and never simulates completions or rearming", () => {
  const planters = [planter({ nextDueAt: NOW + MIN })];
  const collections = [collection({ nextDueAt: 0 })];
  const before = structuredClone({ planters, collections });
  const at = (time: number) =>
    scenario(planters, collections, { at: time, order: "plantersFirst" });
  const beforeDue = at(NOW + MIN - 1);
  expect(beforeDue.visits[0]).toMatchObject({
    status: "waiting",
    nextDueAt: NOW + MIN,
  });
  expect(beforeDue.candidate?.kind).toBe("collection");
  expect(beforeDue.comparisons.map(({ candidate }) => candidate?.kind)).toEqual(
    ["collection", "collection", "collection"],
  );
  expect(at(NOW + MIN).candidate?.kind).toBe("planter");
  expect(
    at(NOW + MIN).comparisons.map(({ candidate }) => candidate?.kind),
  ).toEqual(["collection", "planter", "collection"]);
  expect(
    at(NOW + 10000 * MIN).visits.map(({ nextDueAt }) => nextDueAt),
  ).toEqual([NOW + MIN, 0]);
  expect({ planters, collections }).toEqual(before);
});

it("keeps a lane behind its oldest enabled visit even when that visit needs images", () => {
  const head = planter({
    id: "head",
    builtin: { readyImageId: 1, resultImageId: 1 },
    nextDueAt: NOW - 15 * MIN,
    rotation: { lane: 1, startMinute: 690, durationMinutes: 15 },
  });
  const follower = planter({
    id: "follower",
    name: "Petal Planter",
    rotation: { lane: 1, startMinute: 705, durationMinutes: 15 },
  });
  const anotherLane = planter({ id: "another-lane", nextDueAt: NOW + MIN });
  const { visits, candidate } = scenario(
    [follower, head, anotherLane],
    [collection()],
  );
  expect(candidate?.kind).toBe("collection");
  expect(visits).toMatchObject([
    {
      id: "follower",
      status: "laneBlocked",
      waitingFor: "Lane 1 is waiting on Paper Planter.",
    },
    {
      id: "head",
      status: "setup",
      setupIssue: "Choose two different saved images: Ready and Result.",
    },
    { id: "another-lane", status: "waiting" },
    { kind: "collection", status: "due" },
  ]);
  expect(
    scenario(
      [follower, { ...head, enabled: false }, anotherLane],
      [collection()],
    ).candidate?.id,
  ).toBe("follower");
  expect(
    scenario([follower, head, { ...anotherLane, nextDueAt: NOW }], []).candidate
      ?.id,
  ).toBe("another-lane");
});

it("checks the saved travel mode, visit ownership, and every recorded Gather card", () => {
  const ready: MacroProgram = {
    version: 2,
    id: "round-trip",
    name: "Hive round trip",
    accountId: "local",
    loops: 1,
    speed: 1,
    actions: [
      { kind: "keyDown", key: 8 },
      { kind: "keyUp", key: 8 },
    ],
  };
  const profile: BssProfile = {
    ...defaultBssProfile(),
    automaticNavigation: true, // Imported, not the effective account mode.
    routeProgramId: "both",
    returnProgramId: "both",
    planters: [planter({ builtin: undefined, programId: ready.id })],
    collections: [collection({ builtin: undefined, programId: ready.id })],
  };
  const one = fieldFromProfile(profile, "one");
  const two = {
    ...one,
    id: "two",
    field: "Bamboo",
    returnProgramId: "foreign",
  };
  const programs = [
    ready,
    { ...ready, id: "both", accountId: undefined },
    { ...ready, id: "foreign", accountId: "other" },
  ];
  const inputs = {
    profile: { ...profile, fieldRotation: [one, two] },
    automatic: false,
    programs,
    templates,
    accountId: "local",
    at: NOW,
  };
  const missing = previewDetours(inputs);
  expect(missing.candidate).toBeUndefined();
  expect(missing.visits.map(({ setupIssue }) => setupIssue)).toEqual(
    Array(2).fill("Gather card 2 (Bamboo) needs a field-to-hive route."),
  );

  expect(previewDetours({ ...inputs, profile }).candidate?.kind).toBe(
    "planter",
  );
  expect(
    previewDetours({ ...inputs, profile, automatic: true }).candidate,
  ).toBeUndefined();
  expect(
    previewDetours({ ...inputs, profile, accountIssue: "Game setup missing" })
      .candidate,
  ).toBeUndefined();
  for (const accountId of [undefined, "other"]) {
    expect(
      previewDetours({
        ...inputs,
        profile,
        programs: [{ ...ready, accountId }, programs[1]],
      }).candidate,
    ).toBeUndefined();
  }
});

it("excludes off visits, incompatible targets, duplicated targets and invalid draft timers", () => {
  const { candidate, visits, comparisons } = scenario(
    [planter({ enabled: false }), planter({ id: "invalid", nextDueAt: NaN })],
    [
      collection({ id: "honey-a" }),
      collection({ id: "honey-b" }),
      collection({
        id: "invalid-clock",
        builtin: "clock",
        programId: "recorded",
      }),
      collection({
        id: "invalid-treat",
        builtin: "treatdis",
        intervalMinutes: 59,
      }),
    ],
  );
  expect(candidate).toBeUndefined();
  expect(comparisons.every((choice) => !choice.candidate)).toBe(true);
  expect(visits.map(({ status }) => status)).toEqual([
    "off",
    "setup",
    "setup",
    "setup",
    "setup",
    "setup",
  ]);
});
