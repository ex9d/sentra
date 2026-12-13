import { useEffect, useId, useMemo, useState } from "react";
import { ChevronRight, Compass } from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { Field, inputClass, Panel } from "./controls";
import { previewDetours, type DetourVisit } from "./detourSchedule";
import { ROUTINE_PRIORITIES, type RoutineOrder } from "./visitSchedule";

const horizons = [
  [0, "Now"],
  [15, "In 15 minutes"],
  [60, "In 1 hour"],
  [360, "In 6 hours"],
  [1440, "In 24 hours"],
  [10080, "In 7 days"],
  [43200, "In 30 days"],
] as const;

const badges = {
  off: [
    "Off",
    "bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]",
  ],
  setup: ["Needs setup", "bg-amber-500/15"],
  laneBlocked: ["Lane blocked", "bg-amber-500/15"],
  waiting: ["Waiting", "bg-[var(--color-surface-hover)]"],
  due: ["Due", "bg-emerald-500/15"],
} satisfies Record<DetourVisit["status"], [string, string]>;

function LocalTime({ at }: { at: number }) {
  const date = new Date(at);
  return (
    <time className="tabular-nums" dateTime={date.toISOString()}>
      {date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

const visitContext = ({ kind, name, destination }: DetourVisit) =>
  [
    kind === "planter" ? "Planter" : "Collection",
    destination !== name && destination,
  ]
    .filter(Boolean)
    .join(" · ");

export default function DetourPreview({
  draft,
  ...schedule
}: Omit<Parameters<typeof previewDetours>[0], "at" | "order"> & {
  draft: boolean;
}) {
  const { profile, accountId, programs, templates, automatic, accountIssue } =
    schedule;
  const [minutes, setMinutes] = useState(0);
  const [override, setOverride] = useState<RoutineOrder | "">("");
  const [compareOrders, setCompareOrders] = useState(false);
  const comparisonId = useId();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  const at = now + minutes * 60_000;
  const profileOrder = profile.jobPriority ?? "earliestDue";
  const order = override || profileOrder;
  const { visits, candidate, reason, comparisons } = useMemo(
    () =>
      previewDetours({
        profile,
        accountId,
        programs,
        templates,
        automatic,
        accountIssue,
        at,
        order,
      }),
    [
      profile,
      accountId,
      programs,
      templates,
      automatic,
      accountIssue,
      at,
      order,
    ],
  );
  const emptyCandidate = accountIssue
    ? "Setup required"
    : visits.length
      ? "No eligible visit is due"
      : "No visits in this profile";

  return (
    <Panel title="Detour preview">
      <p className="text-xs text-[var(--color-text-secondary)]">
        Try a different time or task order to see which visit could go first at
        a safe Gather boundary.
      </p>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <Field label="Preview time">
          <select
            className={inputClass}
            value={minutes}
            onChange={(event) => {
              setNow(Date.now());
              setMinutes(Number(event.target.value));
            }}
          >
            {horizons.map(([offset, label]) => (
              <option key={offset} value={offset}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Preview task order">
          <select
            className={inputClass}
            value={override}
            onChange={(event) =>
              setOverride(event.target.value as RoutineOrder | "")
            }
          >
            <option value="">Use profile order</option>
            {ROUTINE_PRIORITIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-2xs text-[var(--color-text-secondary)]">
        <p>
          {draft
            ? "Unsaved profile draft and its timers"
            : "Saved profile timers"}
          {!accountIssue &&
            (automatic
              ? " · Saved Automatic travel"
              : " · Saved recorded travel")}
        </p>
        <p>
          <LocalTime at={at} /> local
        </p>
      </div>
      <div
        role="status"
        aria-label="Schedule-only first candidate"
        className="flex min-w-0 items-start gap-2.5 rounded-[var(--control-radius)] border border-[var(--accent-color)]/30 bg-[var(--accent-color)]/8 p-2.5"
      >
        <Compass
          size={18}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-[var(--accent-color-text)]"
        />
        <div className="min-w-0 wrap-break-word">
          <p className="text-2xs font-medium text-[var(--color-text-secondary)]">
            Schedule-only first candidate
          </p>
          <p className="mt-0.5 text-sm font-semibold">
            {candidate?.name ?? emptyCandidate}
          </p>
          {(candidate || accountIssue) && (
            <p className="mt-0.5 text-2xs text-[var(--color-text-secondary)]">
              {candidate
                ? `${visitContext(candidate)}. ${reason}`
                : accountIssue}
            </p>
          )}
        </div>
      </div>
      <p className="text-2xs leading-relaxed text-[var(--color-text-secondary)]">
        Assumes no intervening completions. Live retries, position and safety
        checks aren’t included. Previewing doesn’t save changes or run anything.
      </p>
      <div className="@container space-y-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-1.5"
          aria-expanded={compareOrders}
          aria-controls={comparisonId}
          onClick={() => setCompareOrders((open) => !open)}
        >
          <ChevronRight
            size={13}
            className={compareOrders ? "rotate-90" : undefined}
            aria-hidden="true"
          />
          Compare task orders
        </Button>
        <div id={comparisonId} hidden={!compareOrders}>
          {compareOrders && (
            <>
              <p className="mb-2 text-2xs text-[var(--color-text-secondary)]">
                Same visits and preview time for every order. Change Task order
                and save the profile to apply a different priority.
              </p>
              <ul
                role="list"
                aria-label="First candidate by task order"
                className="grid gap-2 @min-[34rem]:grid-cols-3"
              >
                {comparisons.map(({ order, label, candidate, reason }) => (
                  <li
                    key={order}
                    className="min-w-0 space-y-1 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/55 p-2.5 text-xs wrap-break-word"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="font-medium text-[var(--color-text-secondary)]">
                        {label}
                      </p>
                      {order === profileOrder && (
                        <span className="rounded-full bg-[var(--accent-color)]/12 px-1.5 py-0.5 text-3xs text-[var(--accent-color-text)]">
                          Profile order
                        </span>
                      )}
                    </div>
                    <p className="font-semibold">
                      {candidate?.name ?? emptyCandidate}
                    </p>
                    {candidate && (
                      <p className="text-2xs leading-snug text-[var(--color-text-secondary)]">
                        {visitContext(candidate)}. {reason}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      {!accountIssue &&
        visits.some((visit) => visit.status !== "off" && visit.setupIssue) && (
          <p className="text-2xs text-amber-400">
            Fix setup issues on enabled visits before running.
          </p>
        )}
      {visits.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold">Visits at this time</h4>
          <ul
            role="list"
            aria-label="Visits at this time"
            className="divide-y divide-[var(--color-border)] rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/55"
          >
            {visits.map((visit) => {
              const [label, color] = badges[visit.status];
              const first = candidate === visit;
              return (
                <li
                  key={`${visit.kind}:${visit.id}`}
                  className="flex min-w-0 items-start justify-between gap-2 px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0 wrap-break-word">
                    <p className="font-medium">{visit.name}</p>
                    <p className="mt-0.5 text-2xs text-[var(--color-text-secondary)]">
                      {visitContext(visit)}
                      {visit.status === "waiting" && (
                        <>
                          {" "}
                          · Timer due <LocalTime at={visit.nextDueAt} /> local
                        </>
                      )}
                    </p>
                    {(visit.waitingFor ||
                      (!accountIssue && visit.setupIssue)) && (
                      <p className="mt-0.5 text-2xs leading-snug text-[var(--color-text-secondary)]">
                        {[visit.waitingFor, !accountIssue && visit.setupIssue]
                          .filter(Boolean)
                          .join(" ")}
                      </p>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-3xs font-medium ${color}`}
                  >
                    {first ? "First candidate" : label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
  );
}
