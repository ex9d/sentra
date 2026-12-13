import type { recordedTravelSetup } from "./routeEligibility";
import { validVisitTime } from "./visitSchedule";
import {
  BUILTIN_COLLECTION_ITEMS,
  type BuiltinCollectionKey,
  type CollectionSchedule,
} from "./types";

const targets = new Map(
  BUILTIN_COLLECTION_ITEMS.map((item) => [item.key, item]),
);
export const collectionTarget = (key: BuiltinCollectionKey) => targets.get(key);

export function collectionTargetInUse(
  collections: CollectionSchedule[],
  key: BuiltinCollectionKey,
  id: string,
) {
  return collections.some(
    (job) => job.id !== id && job.enabled && job.builtin === key,
  );
}

export function describeCollection(
  job: CollectionSchedule,
  collections: CollectionSchedule[],
  automatic: boolean,
  travel: ReturnType<typeof recordedTravelSetup> | undefined,
) {
  const builtin = job.builtin ? collectionTarget(job.builtin) : undefined;
  const recording = job.builtin
    ? undefined
    : travel?.recordings.find(({ id }) => id === job.programId);
  const gatherGap =
    !automatic && recording ? travel?.missingTravel[0] : undefined;
  let setupIssue: string | undefined;
  if (job.builtin) {
    if (!automatic)
      setupIssue =
        "Turn on and save Automatic travel in Game → Routing to run this target.";
    else if (!builtin || job.programId)
      setupIssue = "Choose a supported collection target.";
    else if (collectionTargetInUse(collections, builtin.key, job.id))
      setupIssue = "This target is already enabled in another routine.";
  } else {
    if (automatic)
      setupIssue =
        "This routine needs recorded travel. Turn off Automatic travel in Game → Routing or use a built-in target.";
    else if (!recording)
      setupIssue = job.programId
        ? "The selected recording is missing or incompatible. Choose another hive round trip."
        : "Choose a recorded hive round trip.";
    else if (gatherGap)
      setupIssue = "Complete the Gather routes under Recorded routines.";
  }
  if (!setupIssue && !job.name.trim()) setupIssue = "Enter a routine name.";
  const timestamp = job.nextDueAt ?? 0;
  const deadline = validVisitTime(timestamp) ? new Date(timestamp) : null;
  const timerValid =
    deadline !== null &&
    Number.isInteger(job.intervalMinutes) &&
    job.intervalMinutes >= (job.builtin ? 60 : 1) &&
    job.intervalMinutes <= 43200;
  return { builtin, recording, setupIssue, gatherGap, deadline, timerValid };
}
