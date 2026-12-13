import { expect, it } from "vitest";
import {
  normalizeServerHistory,
  quickProfiles,
  quickProfileSource,
  serverJoinLink,
} from "./nativePanelData";

const visit = {
  id: "one",
  accountId: "account-one",
  placeId: 456,
  jobId: "12345678-1234-1234-1234-123456789abc",
  visitedAt: 1000,
};

it("sorts valid visits newest first, deduplicates IDs, and reports malformed rows", () => {
  const history = normalizeServerHistory([
    visit,
    { ...visit, id: "two", visitedAt: 2000 },
    { ...visit, visitedAt: 3000 },
    { ...visit, id: "unsafe", placeId: Number.MAX_SAFE_INTEGER + 1 },
    { ...visit, id: "invalid-job", jobId: "not-a-server" },
    null,
  ]);
  expect(history.visits.map((entry) => entry.visitedAt)).toEqual([3000, 2000]);
  expect(history.ignored).toBe(3);
  expect(() => normalizeServerHistory({ visits: [] })).toThrow("not a list");
});

it("copies the place and exact server ID into a Roblox join link", () => {
  expect(serverJoinLink(visit)).toBe(
    "https://www.roblox.com/games/start?placeId=456&gameInstanceId=12345678-1234-1234-1234-123456789abc",
  );
});

it("quick profiles contain only supported graphics and FPS settings", () => {
  for (const profile of quickProfiles) {
    const parsed = JSON.parse(quickProfileSource(profile.settings));
    expect(parsed).toMatchObject({ format: "sentra-performance", version: 1 });
    expect(Object.keys(parsed.settings).sort()).toEqual([
      "fpsCap",
      "fpsCapEnabled",
      "lowGraphics",
    ]);
  }
});
