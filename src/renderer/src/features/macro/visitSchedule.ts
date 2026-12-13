import type { BssProfile } from "./types";

export const ROUTINE_PRIORITIES = [
  ["earliestDue", "Earliest due first"],
  ["plantersFirst", "Planters first"],
  ["collectionsFirst", "Collections first"],
] as const;
export type RoutineOrder = NonNullable<BssProfile["jobPriority"]>;

export const MAX_VISIT_TIME = 8_640_000_000_000_000;
export const validVisitTime = (timestamp: number) =>
  Number.isSafeInteger(timestamp) &&
  timestamp >= 0 &&
  timestamp <= MAX_VISIT_TIME;

type ScheduledVisit = { id: string; nextDueAt: number };
const utf8 = new TextEncoder();

export function compareVisitOrder(a: ScheduledVisit, b: ScheduledVisit) {
  // An invalid draft time must not let a later block overtake its lane head.
  const left = validVisitTime(a.nextDueAt) ? a.nextDueAt : -1;
  const right = validVisitTime(b.nextDueAt) ? b.nextDueAt : -1;
  if (left !== right) return left - right;
  if (a.id === b.id) return 0;
  // Rust compares str IDs by UTF-8 bytes, not locale or UTF-16 order.
  const aBytes = utf8.encode(a.id);
  const bBytes = utf8.encode(b.id);
  for (let i = 0; i < Math.min(aBytes.length, bBytes.length); i++) {
    if (aBytes[i] !== bBytes[i]) return aBytes[i] - bBytes[i];
  }
  return aBytes.length - bBytes.length;
}
