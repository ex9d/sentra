import {
  eligiblePlanterFieldAction,
  eligibleScheduledRoute,
  gatherTravelIssue,
  type GatherTravelGap,
} from "./routeEligibility";
import {
  compareVisitOrder,
  MAX_VISIT_TIME,
  validVisitTime,
} from "./visitSchedule";
import {
  BSS_FIELDS,
  type ImageTemplate,
  type MacroProgram,
  type PlanterLane,
  type PlanterRotation,
  type PlanterSchedule,
} from "./types";

export const PLANTER_LANES = [1, 2, 3] as const;
export const MAX_PLANTER_TRACKS = PLANTER_LANES.length;
export const MAX_PLANTER_BLOCKS_PER_LANE = 12;
export const ROTATION_STEP_MINUTES = 15;
export const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;
const DAY_MS = DAY_MINUTES * MINUTE_MS;
export const validPlanterVisitTime = validVisitTime;

export const blockEnd = ({ startMinute, durationMinutes }: PlanterRotation) =>
  startMinute + durationMinutes;

export const utcTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export function durationLabel(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(" ");
}

function validBlock(block: PlanterRotation) {
  return (
    PLANTER_LANES.includes(block.lane) &&
    block.startMinute >= 0 &&
    block.startMinute % ROTATION_STEP_MINUTES === 0 &&
    block.durationMinutes >= ROTATION_STEP_MINUTES &&
    block.durationMinutes % ROTATION_STEP_MINUTES === 0 &&
    blockEnd(block) <= DAY_MINUTES
  );
}

export function nextRotationVisit(block: PlanterRotation, after: number) {
  if (!validBlock(block) || !Number.isInteger(after) || after < 0)
    return undefined;
  const end = after - (after % DAY_MS) + blockEnd(block) * MINUTE_MS;
  const next = end > after ? end : end + DAY_MS;
  return next <= MAX_VISIT_TIME ? next : undefined;
}

export function planterLanes(planters: PlanterSchedule[]) {
  const lanes = PLANTER_LANES.map((): PlanterSchedule[] => []);
  for (const job of planters) {
    if (job.rotation) lanes[job.rotation.lane - 1]?.push(job);
  }
  const empty = lanes.filter((lane) => !lane.length);
  for (const job of planters) {
    if (!job.rotation) empty.shift()?.push(job);
  }
  return lanes.map((lane) =>
    lane.sort(
      (a, b) => (a.rotation?.startMinute ?? 0) - (b.rotation?.startMinute ?? 0),
    ),
  );
}

export function enabledPlanterHead(lane: PlanterSchedule[]) {
  return lane.reduce<PlanterSchedule | undefined>((head, job) => {
    if (job.enabled && (!head || compareVisitOrder(job, head) < 0)) return job;
    return head;
  }, undefined);
}

export function planterLayoutIssue(planters: PlanterSchedule[]) {
  for (const { rotation, nextDueAt } of planters) {
    if (
      rotation &&
      (!validBlock(rotation) ||
        !validPlanterVisitTime(nextDueAt) ||
        nextDueAt <= 0 ||
        nextDueAt % DAY_MS !== (blockEnd(rotation) * MINUTE_MS) % DAY_MS)
    )
      return "Choose a 15-minute rotation block and a matching visit time within one UTC day.";
  }
  const lanes = planterLanes(planters);
  if (lanes.flat().length !== planters.length)
    return "Use at most three planter lanes. An interval routine takes a whole lane.";
  if (
    lanes.some(
      (lane) =>
        lane.length > MAX_PLANTER_BLOCKS_PER_LANE ||
        lane.some(({ rotation }, index) => {
          const previous = lane[index - 1]?.rotation;
          return (
            previous && rotation && blockEnd(previous) > rotation.startMinute
          );
        }),
    )
  )
    return "Keep blocks in each planter lane separate (at most twelve per lane).";
  return undefined;
}

export function rotationFits(
  planters: PlanterSchedule[],
  id: string,
  block: PlanterRotation,
) {
  if (!validBlock(block)) return false;
  // Excluding the edited block must not cause legacy intervals to jump into its lane.
  const others = planterLanes(planters)[block.lane - 1].filter(
    (job) => job.id !== id,
  );
  return (
    others.length < MAX_PLANTER_BLOCKS_PER_LANE &&
    others.every(
      ({ rotation }) =>
        rotation &&
        (blockEnd(rotation) <= block.startMinute ||
          blockEnd(block) <= rotation.startMinute),
    )
  );
}

export function findRotationPlacement(
  lane: PlanterSchedule[],
  laneNumber: PlanterLane,
  now: number,
) {
  if (
    lane.length >= MAX_PLANTER_BLOCKS_PER_LANE ||
    lane.some((job) => !job.rotation)
  )
    return undefined;
  const gaps: Array<[number, number]> = [];
  let end = 0;
  for (const { rotation } of lane) {
    if (!rotation) return undefined;
    if (end < rotation.startMinute) gaps.push([end, rotation.startMinute]);
    end = blockEnd(rotation);
  }
  if (end < DAY_MINUTES) gaps.push([end, DAY_MINUTES]);
  const preferred =
    end ||
    Math.floor((now % DAY_MS) / MINUTE_MS / ROTATION_STEP_MINUTES) *
      ROTATION_STEP_MINUTES;
  const gap = gaps.find(
    ([start, end]) => Math.max(preferred, start) + ROTATION_STEP_MINUTES <= end,
  );
  const [start, limit] = gap ?? gaps[0] ?? [0, 0];
  const startMinute = gap ? Math.max(preferred, start) : start;
  const block = {
    lane: laneNumber,
    startMinute,
    durationMinutes: Math.min(120, limit - startMinute),
  };
  return validBlock(block) ? block : undefined;
}

export function rescheduleBlock(
  job: PlanterSchedule,
  rotation: PlanterRotation,
  now: number,
) {
  if (
    job.rotation?.lane === rotation.lane &&
    job.rotation.startMinute === rotation.startMinute &&
    job.rotation.durationMinutes === rotation.durationMinutes
  )
    return job;
  const nextDueAt = nextRotationVisit(rotation, now);
  return nextDueAt === undefined ? job : { ...job, rotation, nextDueAt };
}

export function newPlanterTrack(field: string, index: number): PlanterSchedule {
  return {
    id: crypto.randomUUID(),
    name: `Planter ${index + 1}`,
    field: BSS_FIELDS.some((option) => option === field)
      ? field
      : BSS_FIELDS[0],
    builtin: {},
    programId: "",
    intervalMinutes: 120,
    nextDueAt: 0,
    enabled: false,
  };
}

export const isPlanterImage = ({ id, width, height }: ImageTemplate) =>
  Number.isInteger(id) &&
  id >= 1 &&
  id <= 0xffffffff &&
  width >= 32 &&
  width <= 256 &&
  height >= 10 &&
  height <= 256;

export function planterTravelIssue(
  job: PlanterSchedule,
  automatic: boolean,
  gatherGap?: GatherTravelGap,
) {
  if (job.builtin && !automatic)
    return "Turn on and save Automatic travel in Game → Routing to run the default route.";
  if (!job.builtin && automatic)
    return "A recorded round trip needs recorded travel. Change it in Game → Routing or use the default field route.";
  if (!job.builtin && gatherGap) return gatherTravelIssue(gatherGap);
  return undefined;
}

export function planterSetupIssue(
  job: PlanterSchedule,
  programs: MacroProgram[],
  templates: ImageTemplate[],
  accountId: string,
) {
  if (!BSS_FIELDS.some((field) => field === job.field))
    return "Choose a planter field.";
  if (job.builtin) {
    const { readyImageId, resultImageId } = job.builtin;
    if (
      readyImageId === resultImageId ||
      ![readyImageId, resultImageId].every((id) =>
        templates.some((image) => image.id === id && isPlanterImage(image)),
      )
    )
      return "Choose two different saved images: Ready and Result.";
    if (
      job.programId &&
      !programs.some(
        (program) =>
          program.id === job.programId &&
          eligiblePlanterFieldAction(program, accountId),
      )
    )
      return "Choose a short field interaction recorded for this account, or use Harvest (E).";
  } else if (
    !programs.some(
      (program) =>
        program.id === job.programId &&
        eligibleScheduledRoute(program, accountId),
    )
  )
    return "Choose a hive-to-hive routine recorded for this account.";
  return undefined;
}
