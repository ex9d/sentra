import { profileFields } from "./gatherFieldSettings";
import type { BssProfile, MacroProgram } from "./types";

export function eligibleCalibratedRoute(
  program: MacroProgram,
  accountId: string,
) {
  if (
    (program.accountId ?? accountId) !== accountId ||
    program.loops !== 1 ||
    program.speed !== 1 ||
    !program.actions.length
  )
    return false;
  const held = new Set<string>();
  const boundaries = [""];
  for (const action of program.actions) {
    const down = action.kind === "keyDown" || action.kind === "mouseDown";
    const up = action.kind === "keyUp" || action.kind === "mouseUp";
    if (down || up) {
      const key = action.key ?? 0;
      if (
        !Number.isInteger(key) ||
        (action.kind.startsWith("mouse")
          ? key < 1 || key > 3
          : key < 4 || key > 231)
      )
        return false;
      const input = `${action.kind.startsWith("mouse") ? "mouse" : "key"}:${action.key}`;
      if (down === held.has(input)) return false;
      if (down) held.add(input);
      else held.delete(input);
    }
    boundaries.push([...held].sort().join(","));
  }
  return (
    !held.size &&
    program.actions.every((action, index) => {
      if (action.kind !== "ifImage") return true;
      const skip = action.skipCount ?? 0;
      return (
        Number.isInteger(skip) &&
        skip >= 0 &&
        index + 1 + skip < boundaries.length &&
        boundaries[index + 1] === boundaries[index + 1 + skip]
      );
    })
  );
}

export function eligibleScheduledRoute(
  program: MacroProgram,
  accountId: string,
) {
  return (
    program.accountId === accountId &&
    eligibleCalibratedRoute(program, accountId)
  );
}

export interface GatherTravelGap {
  id: string;
  slot: number;
  field: string;
  need: string;
}

export function gatherTravelIssue(gap: GatherTravelGap) {
  return `Gather card ${gap.slot} (${gap.field}) needs ${gap.need}.`;
}

export function recordedTravelSetup(
  profile: BssProfile,
  programs: MacroProgram[],
  accountId: string,
) {
  const compatible = programs.filter((program) =>
    eligibleCalibratedRoute(program, accountId),
  );
  const routeIds = new Set(compatible.map(({ id }) => id));
  const cards = profileFields(profile);
  const missingTravel = cards.flatMap<GatherTravelGap>((card, index) => {
    const outbound = !!card.routeProgramId && routeIds.has(card.routeProgramId);
    const returning =
      !!card.returnProgramId && routeIds.has(card.returnProgramId);
    if (outbound && returning) return [];
    return [
      {
        id: card.id,
        slot: index + 1,
        field: card.field,
        need: outbound
          ? "a field-to-hive route"
          : returning
            ? "a hive-to-field route"
            : "routes in both directions",
      },
    ];
  });
  return {
    // Unassigned routes can be Gather travel, but not scheduled round trips.
    recordings: compatible.filter((program) => program.accountId === accountId),
    cardCount: cards.length,
    missingTravel,
  };
}

export function eligiblePlanterFieldAction(
  program: MacroProgram,
  accountId: string,
) {
  return (
    eligibleScheduledRoute(program, accountId) &&
    program.actions.length <= 256 &&
    program.actions.some(
      ({ kind }) => kind === "keyDown" || kind === "mouseDown",
    ) &&
    program.actions.reduce(
      (ms, action) => ms + (action.delayMs ?? 0) + (action.durationMs ?? 0),
      0,
    ) <= 20_000 &&
    program.actions.every(({ kind, key = 0 }) => {
      switch (kind) {
        case "wait":
        case "mouseMove":
        case "scroll":
          return true;
        case "keyDown":
        case "keyUp":
          return key === 8 || (key >= 30 && key <= 38);
        case "mouseDown":
        case "mouseUp":
          return key === 1;
        default:
          return false;
      }
    })
  );
}
