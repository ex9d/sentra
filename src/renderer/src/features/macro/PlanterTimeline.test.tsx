import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PlanterTimeline, {
  planterScheduleStatus,
  planterTimelineWindow,
} from "./PlanterTimeline";
import type { PlanterSchedule } from "./types";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-28T10:00:00Z");
const planter = (changes: Partial<PlanterSchedule> = {}): PlanterSchedule => ({
  id: "slot-one",
  name: "Clover routine",
  field: "Clover",
  programId: "own-recorded-route",
  intervalMinutes: 120,
  nextDueAt: NOW + HOUR,
  enabled: true,
  ...changes,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("distinguishes disabled, immediately due, overdue and scheduled routines", () => {
  expect(
    planterScheduleStatus(planter({ enabled: false, nextDueAt: 0 }), NOW),
  ).toBe("disabled");
  expect(planterScheduleStatus(planter({ nextDueAt: 0 }), NOW)).toBe("due");
  expect(planterScheduleStatus(planter({ nextDueAt: NOW - HOUR }), NOW)).toBe(
    "due",
  );
  expect(planterScheduleStatus(planter({ nextDueAt: NOW }), NOW)).toBe("due");
  expect(planterScheduleStatus(planter({ nextDueAt: NOW + 1 }), NOW)).toBe(
    "scheduled",
  );
  for (const nextDueAt of [NaN, Infinity, -1, 9e15]) {
    expect(planterScheduleStatus(planter({ nextDueAt }), NOW)).toBe("invalid");
  }
});

it("keeps elapsed-time horizons and paging correct across a local daylight-saving transition", () => {
  const beforeClockChange = Date.parse("2026-10-25T00:45:00Z");
  const current = planterTimelineWindow(beforeClockChange, 24, 0);
  const next = planterTimelineWindow(beforeClockChange, 24, 1);
  const previous = planterTimelineWindow(beforeClockChange, 24, -1);
  expect(current.start).toBe(Date.parse("2026-10-25T00:00:00Z"));
  expect(current.end - current.start).toBe(24 * HOUR);
  expect(next.start).toBe(current.end);
  expect(previous.end).toBe(current.start);
  expect(
    planterTimelineWindow(beforeClockChange, 12, 0).end - current.start,
  ).toBe(12 * HOUR);
});

it("shows one real next-run marker while horizon controls reveal later scheduled dates", () => {
  const upcoming = new Date(NOW + 18 * HOUR);
  render(
    <PlanterTimeline planters={[planter({ nextDueAt: upcoming.getTime() })]} />,
  );
  const summary = within(
    screen.getByRole("group", { name: "Planter schedule summary" }),
  );
  const date = upcoming.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
  const time = upcoming.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  expect(
    summary.getByText(`${date} at ${time} local`).getAttribute("datetime"),
  ).toBe(upcoming.toISOString());
  const slot = screen.getByRole("group", { name: "Planter slot 1" });
  expect(within(slot).getByText("Scheduled")).toBeTruthy();
  expect(within(slot).getByText("Clover · Every 2h")).toBeTruthy();
  expect(within(slot).queryByText(/^Later:/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show 12 hours" }));
  expect(within(slot).getByText(/^Later:/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next timeline window" }));
  expect(within(slot).queryByText(/^Later:/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Now" }));
  expect(within(slot).getByText(/^Later:/)).toBeTruthy();
  expect(
    screen.getAllByLabelText(/^Next visit for Clover routine:/),
  ).toHaveLength(1);
  expect(screen.getByText(/timers, not growth/i)).toBeTruthy();
  expect(screen.getByText("Growth: unknown")).toBeTruthy();
  expect(
    screen.getByTitle("Sentra does not measure planter growth."),
  ).toBeTruthy();
  expect(screen.queryByText(/nectar|harvested/i)).toBeNull();
});

it("handles empty slots and invalid editable dates without drawing invented events", () => {
  const { container, rerender } = render(<PlanterTimeline planters={[]} />);
  expect(screen.getAllByText("No routine assigned")).toHaveLength(3);
  expect(screen.queryByLabelText(/^Next visit for/)).toBeNull();
  rerender(<PlanterTimeline planters={[planter({ nextDueAt: NaN })]} />);
  expect(screen.getByText("Needs a time")).toBeTruthy();
  expect(screen.getByText("Choose a valid visit time")).toBeTruthy();
  expect(container.innerHTML).not.toMatch(/NaN|Infinity|Invalid Date/);
});

it("shows no next visit for an off lane but keeps the routine editable", () => {
  const disabled = planter({ nextDueAt: 0, enabled: false });
  const onEdit = vi.fn();
  const { rerender } = render(
    <PlanterTimeline planters={[disabled]} onEdit={onEdit} />,
  );
  const lane = within(screen.getByRole("group", { name: "Planter slot 1" }));
  expect(lane.queryByLabelText(/^Next visit for/)).toBeNull();
  expect(lane.getByText("Off")).toBeTruthy();
  expect(lane.getByText("Lane is off · no visit scheduled")).toBeTruthy();
  expect(screen.getByText("No scheduled visits")).toBeTruthy();
  const edit = lane.getByRole("button", { name: "Edit Clover routine" });
  fireEvent.click(edit);
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(disabled.id, edit);
  rerender(
    <PlanterTimeline
      planters={[{ ...disabled, enabled: true }]}
      onEdit={onEdit}
    />,
  );
  expect(
    lane.getByLabelText("Next visit for Clover routine: due now"),
  ).toBeTruthy();
});

it("summarizes tied deadlines by stable visit ID, not lane or display-name order", () => {
  const firstLane = planter({ id: "z", name: "Aster", nextDueAt: NOW });
  const secondLane = planter({ id: "a", name: "Zinnia", nextDueAt: NOW });
  const { rerender } = render(
    <PlanterTimeline planters={[firstLane, secondLane]} />,
  );
  const summary = within(
    screen.getByRole("group", { name: "Planter schedule summary" }),
  );
  expect(summary.getByText("Next visit: Zinnia")).toBeTruthy();
  rerender(<PlanterTimeline planters={[secondLane, firstLane]} />);
  expect(summary.getByText("Next visit: Zinnia")).toBeTruthy();
});

it("reschedules only the requested next run and respects disabled edits", () => {
  const onChange = vi.fn();
  const records = [
    planter(),
    planter({ id: "slot-two", name: "Pine routine", enabled: false }),
  ];
  const original = structuredClone(records);
  const { rerender } = render(
    <PlanterTimeline planters={records} onChange={onChange} />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Make Clover routine due now" }),
  );
  expect(onChange).toHaveBeenCalledExactlyOnceWith([
    { ...records[0], nextDueAt: NOW },
    records[1],
  ]);
  expect(records).toEqual(original);
  rerender(<PlanterTimeline planters={records} onChange={onChange} disabled />);
  fireEvent.click(
    screen.getByRole("button", { name: "Make Clover routine due now" }),
  );
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(
    (
      screen.getByRole("button", {
        name: "Make Clover routine due now",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

it("gives adjacent 15-minute blocks independent edit controls without widening the chart bars", () => {
  const onEdit = vi.fn();
  const onChange = vi.fn();
  const records = [
    planter({ rotation: { lane: 1, startMinute: 600, durationMinutes: 15 } }),
    planter({
      id: "slot-two",
      name: "Adjacent routine",
      rotation: { lane: 1, startMinute: 615, durationMinutes: 15 },
      nextDueAt: NOW + 30 * 60_000,
    }),
  ];
  const { rerender } = render(
    <PlanterTimeline planters={records} onEdit={onEdit} onChange={onChange} />,
  );
  const lane = within(screen.getByRole("group", { name: "Planter slot 1" }));
  const edits = within(
    lane.getByRole("group", { name: "Lane 1 block editors" }),
  );
  const first = edits.getByRole("button", {
    name: /Edit Clover routine.*10:00–10:15/,
  });
  const second = edits.getByRole("button", {
    name: /Edit Adjacent routine.*10:15–10:30/,
  });
  expect(edits.getAllByRole("button")).toEqual([first, second]);
  fireEvent.click(second);
  fireEvent.click(first, { detail: 0 }); // keyboard activation
  expect(onEdit.mock.calls).toEqual([
    ["slot-two", second],
    ["slot-one", first],
  ]);
  expect(onChange).not.toHaveBeenCalled();
  const bar = lane.getByRole("button", {
    name: /^Edit Clover routine · Clover ·/,
  });
  expect(bar.parentElement?.style.width).toBe(`${(15 / 1440) * 100}%`);
  rerender(
    <PlanterTimeline
      planters={records}
      onEdit={onEdit}
      onChange={onChange}
      disabled
    />,
  );
  expect((first as HTMLButtonElement).disabled).toBe(true);
});

it("names the two scheduling options and gives an empty lane a direct add action", () => {
  const addBlock = vi.fn();
  const addInterval = vi.fn();
  render(
    <PlanterTimeline
      planters={[]}
      onAddBlock={addBlock}
      onAddInterval={addInterval}
    />,
  );
  expect(screen.getByText(/no planter visits yet/i)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Daily rotation" })).toBeTruthy();
  const daily = screen.getByRole("button", { name: "Add daily block" });
  fireEvent.click(daily);
  expect(addBlock).toHaveBeenLastCalledWith(
    expect.objectContaining({ lane: 1 }),
    daily,
  );
  const laneThree = screen.getByRole("button", { name: "Add block to lane 3" });
  fireEvent.click(laneThree);
  expect(addBlock).toHaveBeenLastCalledWith(
    expect.objectContaining({ lane: 3 }),
    laneThree,
  );
  const interval = screen.getByRole("button", { name: "Add interval" });
  fireEvent.click(interval);
  expect(addInterval).toHaveBeenCalledExactlyOnceWith(interval);
});

it("illustrates each block and flags a lane whose oldest enabled visit needs setup", () => {
  const paper = planter({
    name: "Paper Planter",
    nextDueAt: NOW + 15 * 60_000,
    rotation: { lane: 1, startMinute: 600, durationMinutes: 15 },
  });
  const clay = planter({
    id: "slot-two",
    name: " Blue Clay ",
    nextDueAt: NOW + 30 * 60_000,
    rotation: { lane: 1, startMinute: 615, durationMinutes: 15 },
  });
  render(
    <PlanterTimeline
      planters={[paper, clay]}
      needsSetup={(job) => job.id === paper.id}
      onEdit={vi.fn()}
    />,
  );
  const edits = within(
    screen.getByRole("group", { name: "Lane 1 block editors" }),
  );
  const blocked = edits.getByRole("button", {
    name: /edit Paper Planter.*needs setup/i,
  });
  expect(blocked.querySelector('[data-planter-icon="paper"]')).toBeTruthy();
  expect(
    edits
      .getByRole("button", { name: /edit Blue Clay/i })
      .querySelector('[data-planter-icon="blue-clay"]'),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next visits" }));
  const lane = within(screen.getByRole("group", { name: "Planter slot 1" }));
  expect(lane.getByText("Needs setup")).toBeTruthy();
  expect(lane.queryByLabelText(/^Next visit for/)).toBeNull();
  expect(lane.queryByText(/Blue Clay/)).toBeNull();
  const summary = within(
    screen.getByRole("group", { name: "Planter schedule summary" }),
  );
  expect(summary.getByText("No scheduled visits")).toBeTruthy();
});
