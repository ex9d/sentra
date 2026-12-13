import { z } from "zod";
import type { PerformanceProfile } from "@renderer/api/native";

export const MAX_PROFILE_BYTES = 64 * 1024;

const visitSchema = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  placeId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  jobId: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  visitedAt: z.number().int().min(0).max(8_640_000_000_000_000),
});

export type ServerVisit = z.infer<typeof visitSchema>;

export function normalizeServerHistory(value: unknown) {
  if (!Array.isArray(value))
    throw new Error(
      "Saved server history is not a list. Refresh to try again.",
    );
  const byId = new Map<string, ServerVisit>();
  let ignored = 0;
  for (const item of value) {
    const parsed = visitSchema.safeParse(item);
    if (!parsed.success) {
      ignored++;
      continue;
    }
    const previous = byId.get(parsed.data.id);
    if (!previous || previous.visitedAt < parsed.data.visitedAt)
      byId.set(parsed.data.id, parsed.data);
  }
  return {
    visits: [...byId.values()].sort(
      (left, right) => right.visitedAt - left.visitedAt,
    ),
    ignored,
  };
}

export function serverJoinLink(visit: ServerVisit): string {
  const url = new URL("https://www.roblox.com/games/start");
  url.searchParams.set("placeId", String(visit.placeId));
  url.searchParams.set("gameInstanceId", visit.jobId);
  return url.toString();
}

export const quickProfiles: {
  name: string;
  description: string;
  settings: PerformanceProfile;
}[] = [
  {
    name: "Low usage",
    description: "30 FPS · reduced graphics",
    settings: { fpsCapEnabled: true, fpsCap: 30, lowGraphics: true },
  },
  {
    name: "Balanced",
    description: "60 FPS · standard graphics",
    settings: { fpsCapEnabled: true, fpsCap: 60, lowGraphics: false },
  },
  {
    name: "High refresh",
    description: "144 FPS · standard graphics",
    settings: { fpsCapEnabled: true, fpsCap: 144, lowGraphics: false },
  },
];

export function quickProfileSource(settings: PerformanceProfile): string {
  return JSON.stringify(
    { format: "sentra-performance", version: 1, settings },
    null,
    2,
  );
}
