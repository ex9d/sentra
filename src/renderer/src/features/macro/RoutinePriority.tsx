import { Field, inputClass, Panel } from "./controls";
import type { BssProfile } from "./types";
import { ROUTINE_PRIORITIES } from "./visitSchedule";

export default function RoutinePriority({
  profile,
  onChange,
  disabled,
}: {
  profile: BssProfile;
  onChange: (profile: BssProfile) => void;
  disabled: boolean;
}) {
  return (
    <Panel
      title="Routine priority"
      description="At a safe Gather boundary, Sentra can take one eligible detour before the next trip."
    >
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="min-w-48 flex-1">
          <Field label="When several routines are due">
            <select
              className={inputClass}
              value={profile.jobPriority ?? "earliestDue"}
              disabled={disabled}
              onChange={(event) =>
                onChange({
                  ...profile,
                  jobPriority: event.target.value as BssProfile["jobPriority"],
                })
              }
            >
              {ROUTINE_PRIORITIES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="pb-2 text-2xs tabular-nums text-[var(--color-text-muted)]">
          {profile.planters.filter((job) => job.enabled).length} planters ·{" "}
          {(profile.collections ?? []).filter((job) => job.enabled).length}{" "}
          collections enabled
        </div>
      </div>
    </Panel>
  );
}
