import { beforeEach, expect, it, vi } from "vitest";
import { lookupServerRegion, serverIp } from "./serverRegion";
import { RobloxGameService } from "./GameService";
import { gamesOperations } from "./GameOperations";
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@renderer/api/transport", () => ({
  request: mocks.request,
  requestWithCsrf: vi.fn(),
}));
beforeEach(() => {
  mocks.request.mockReset();
});

it("normalizes IPv4 and IPv6 server endpoints and rejects paths and hostnames", () => {
  expect(serverIp(" 8.8.8.8:1234 ")).toBe("8.8.8.8");
  expect(serverIp("[2001:4860:4860::8888]:1234")).toBe("2001:4860:4860::8888");
  expect(serverIp("2001:4860:4860::8844")).toBe("2001:4860:4860::8844");
  for (const input of [
    "",
    "example.com",
    "8.8.8.8/../json",
    "999.1.1.1",
    "[::1]/anything",
  ]) {
    expect(() => serverIp(input)).toThrow(/valid IP/);
  }
});
it("uses the permitted HTTPS provider, deduplicates concurrent lookups, and caches locations", async () => {
  mocks.request.mockResolvedValue({ country_code: "us", region: "California" });
  const results = await Promise.all([
    lookupServerRegion("1.1.1.1:1234"),
    lookupServerRegion("1.1.1.1:4567"),
  ]);
  expect(results).toEqual(["US, California", "US, California"]);
  expect(mocks.request).toHaveBeenCalledOnce();
  expect(mocks.request.mock.calls[0][1]).toEqual({
    url: "https://ipapi.co/1.1.1.1/json/",
  });
  expect(await lookupServerRegion("1.1.1.1")).toBe("US, California");
  expect(mocks.request).toHaveBeenCalledOnce();
});
it("does not cache provider failures as valid regions", async () => {
  mocks.request.mockResolvedValueOnce({ error: true });
  await expect(lookupServerRegion("9.9.9.9")).rejects.toThrow(/unavailable/);
  mocks.request.mockResolvedValueOnce({ country_code: "DE", region: "Hesse" });
  expect(await lookupServerRegion("9.9.9.9")).toBe("DE, Hesse");
});
it("escapes server cursors and never substitutes universe IDs into a place endpoint", async () => {
  mocks.request.mockResolvedValueOnce({ data: [], nextPageCursor: null });
  await RobloxGameService.getGameServers(
    "123",
    "next+/=&cursor",
    10,
    "Asc",
    true,
  );
  const url = new URL(mocks.request.mock.calls[0][1].url);
  expect(url.searchParams.get("cursor")).toBe("next+/=&cursor");
  expect(url.searchParams.get("sortOrder")).toBe("Asc");
  mocks.request.mockReset().mockRejectedValue({ statusCode: 404 });
  await expect(RobloxGameService.getGameServers("123")).rejects.toEqual({
    statusCode: 404,
  });
  expect(mocks.request).toHaveBeenCalledOnce();
});
it("accepts absent optional session IDs when exploring and searching games", () => {
  expect(
    gamesOperations.get_games_in_sort.schema.safeParse([
      "recommended",
      undefined,
    ]).success,
  ).toBe(true);
  expect(
    gamesOperations.search_games.schema.safeParse(["game", undefined]).success,
  ).toBe(true);
});
