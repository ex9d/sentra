import { describeCollection } from "./collectionSettings";
import {
  enabledPlanterHead,
  planterLanes,
  planterLayoutIssue,
  planterSetupIssue,
  planterTravelIssue,
} from "./planterSettings";
import { gatherTravelIssue, recordedTravelSetup } from "./routeEligibility";
import type {
  BssProfile,
  ImageTemplate,
  MacroProgram,
  PlanterSchedule,
} from "./types";
import {
  compareVisitOrder,
  ROUTINE_PRIORITIES,
  validVisitTime,
  type RoutineOrder,
} from "./visitSchedule";

export interface DetourVisit {
  kind: "planter" | "collection";
  id: string;
  name: string;
  destination: string;
  nextDueAt: number;
  status: "off" | "setup" | "laneBlocked" | "waiting" | "due";
  setupIssue?: string;
  waitingFor?: string;
}

const planterName = (job: PlanterSchedule) =>
  job.name.trim() || job.field || "Unnamed planter";

function visitStatus(
  enabled: boolean,
  nextDueAt: number,
  at: number,
  setupIssue?: string,
  waitingFor?: string,
): DetourVisit["status"] {
  if (!enabled) return "off";
  if (waitingFor) return "laneBlocked";
  if (setupIssue) return "setup";
  return nextDueAt <= at ? "due" : "waiting";
}

function chooseCandidate(
  planter: DetourVisit | undefined,
  collection: DetourVisit | undefined,
  order: RoutineOrder,
) {
  if (!planter || !collection) {
    const candidate = planter ?? collection;
    return {
      candidate,
      reason:
        candidate &&
        `Only ${planter ? "Planter" : "Collection"} visits are eligible and due.`,
    };
  }
  // Match collection_tasks::choose in both native travel modes.
  if (order === "plantersFirst")
    return {
      candidate: planter,
      reason: "Planters take priority when both kinds are due.",
    };
  if (order === "collectionsFirst")
    return {
      candidate: collection,
      reason: "Collections take priority when both kinds are due.",
    };
  return {
    candidate: collection.nextDueAt < planter.nextDueAt ? collection : planter,
    reason:
      collection.nextDueAt === planter.nextDueAt
        ? "Planters win ties between Planters and Collections."
        : "This visit has the oldest eligible deadline.",
  };
}

/** Preview only. Never handles runtime retries, executes visits, or advances timers. */
export function previewDetours({
  profile,
  programs,
  templates,
  accountId,
  automatic,
  accountIssue,
  at,
  order = profile.jobPriority ?? "earliestDue",
}: {
  profile: BssProfile;
  programs: MacroProgram[];
  templates: ImageTemplate[];
  accountId: string;
  automatic: boolean;
  accountIssue?: string;
  at: number;
  order?: RoutineOrder;
}) {
  const collections = profile.collections ?? [];
  const recorded =
    !automatic && !accountIssue
      ? recordedTravelSetup(profile, programs, accountId)
      : undefined;
  const laneByJob = new Map<
    PlanterSchedule,
    { lane: number; head?: PlanterSchedule }
  >();
  planterLanes(profile.planters).forEach((jobs, index) => {
    // Like the native scheduler, choose the enabled head before checking eligibility.
    const head = enabledPlanterHead(jobs);
    for (const job of jobs) laneByJob.set(job, { lane: index + 1, head });
  });
  const layoutIssue = planterLayoutIssue(profile.planters);
  const planters = profile.planters.map((job): DetourVisit => {
    const { lane, head } = laneByJob.get(job) ?? {};
    const setupIssue =
      accountIssue ??
      planterTravelIssue(job, automatic, recorded?.missingTravel[0]) ??
      planterSetupIssue(job, programs, templates, accountId) ??
      (!validVisitTime(job.nextDueAt) ||
      !Number.isInteger(job.intervalMinutes) ||
      job.intervalMinutes < 1 ||
      job.intervalMinutes > 43200
        ? "Choose a valid Planter interval and visit time."
        : layoutIssue);
    const waitingFor =
      job.enabled && head && head !== job
        ? `Lane ${lane} is waiting on ${planterName(head)}.`
        : undefined;
    return {
      kind: "planter",
      id: job.id,
      name: planterName(job),
      destination: `${job.field || "No field"}${lane ? ` · Lane ${lane}` : ""}`,
      nextDueAt: job.nextDueAt,
      status: visitStatus(
        job.enabled,
        job.nextDueAt,
        at,
        setupIssue,
        waitingFor,
      ),
      setupIssue,
      waitingFor,
    };
  });
  const collectionVisits = collections.map((job): DetourVisit => {
    const summary = describeCollection(job, collections, automatic, recorded);
    const setupIssue =
      accountIssue ??
      (summary.gatherGap
        ? gatherTravelIssue(summary.gatherGap)
        : summary.setupIssue) ??
      (summary.timerValid
        ? undefined
        : "Choose a valid Collection interval and visit time.");
    const nextDueAt = job.nextDueAt ?? 0;
    return {
      kind: "collection",
      id: job.id,
      name: job.name.trim() || "Untitled routine",
      destination:
        summary.builtin?.label ??
        (job.builtin ? "Default route" : "Recorded round trip"),
      nextDueAt,
      status: visitStatus(job.enabled, nextDueAt, at, setupIssue),
      setupIssue,
    };
  });
  const firstDue = (visits: DetourVisit[]): DetourVisit | undefined =>
    visits.filter(({ status }) => status === "due").sort(compareVisitOrder)[0];
  const planter = firstDue(planters);
  const collection = firstDue(collectionVisits);
  const comparisons = ROUTINE_PRIORITIES.map(([option, label]) => ({
    order: option,
    label,
    ...chooseCandidate(planter, collection, option),
  }));
  const { candidate, reason } =
    comparisons.find((row) => row.order === order) ?? comparisons[0];
  return {
    visits: [...planters, ...collectionVisits],
    candidate,
    reason,
    comparisons,
  };
}
