import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeEvent } from "./native";
import { accountFixture } from "../tests/fixtures";
import { sniperCompatibility } from "./sniperCompatibility";

const mocks = vi.hoisted(() => ({
  accounts: vi.fn(),
  settings: vi.fn(),
  request: vi.fn(),
  handler: undefined as ((event: NativeEvent) => void) | undefined,
}));
vi.mock("./data", () => ({
  readAccounts: mocks.accounts,
  readConfig: mocks.settings,
}));
vi.mock("./native", () => ({
  onNativeEvent: (handler: (event: NativeEvent) => void) => {
    mocks.handler = handler;
    return () => {
      mocks.handler = undefined;
    };
  },
}));
vi.mock("./transport", () => ({ request: mocks.request }));
let sessionId = "";
beforeEach(() => {
  vi.useFakeTimers();
  mocks.accounts.mockReset().mockResolvedValue([accountFixture()]);
  mocks.settings.mockReset().mockResolvedValue({ primaryAccountId: "one" });
  mocks.request.mockReset().mockResolvedValue({ code: 0 });
});
afterEach(async () => {
  await sniperCompatibility.clearSession(sessionId);
  vi.useRealTimers();
});
async function create() {
  sessionId = (
    await sniperCompatibility.createSession(
      ["FixtureOne", "FixtureTwo"],
      [],
      false,
      1,
      1000,
    )
  ).sessionId;
}

it("bounds candidate lists, passes, proxies, and request intervals", async () => {
  await expect(
    sniperCompatibility.createSession(
      Array.from({ length: 21 }, (_, index) => `Fixture${index}`),
      [],
      false,
      1,
      1000,
    ),
  ).rejects.toThrow("1 and 20");
  await expect(
    sniperCompatibility.createSession(["Fixture"], [], true, 26, 1000),
  ).rejects.toThrow("1 and 25");
  await expect(
    sniperCompatibility.createSession(["Fixture"], ["proxy"], false, 1, 1000),
  ).rejects.toThrow("Proxy rotation");
  sessionId = (
    await sniperCompatibility.createSession(["Fixture"], [], false, 1, 1)
  ).sessionId;
  expect(
    (await sniperCompatibility.getSession(sessionId)).session?.interval,
  ).toBe(1000);
});

it("uses the saved opaque account reference and never fabricates a birthday", async () => {
  await create();
  await sniperCompatibility.startSniper(sessionId);
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.request).toHaveBeenCalledTimes(1);
  const request = mocks.request.mock.calls[0][1];
  expect(request.headers.cookie).toBe(".ROBLOSECURITY=sentra-account:one");
  expect(request.url).not.toContain("Birthday");
  await vi.advanceTimersByTimeAsync(1000);
  expect(
    (await sniperCompatibility.getSession(sessionId)).session?.status,
  ).toBe("completed");
});

it("prevents concurrent starts and honours pause during account loading", async () => {
  let loaded!: (accounts: unknown) => void;
  mocks.accounts.mockImplementation(
    () =>
      new Promise((resolve) => {
        loaded = resolve;
      }),
  );
  await create();
  const first = sniperCompatibility.startSniper(sessionId);
  await sniperCompatibility.startSniper(sessionId);
  expect(mocks.accounts).toHaveBeenCalledTimes(1);
  await sniperCompatibility.pauseSession(sessionId);
  loaded([accountFixture()]);
  expect((await first).success).toBe(false);
  expect(mocks.request).not.toHaveBeenCalled();
  expect(
    (await sniperCompatibility.getSession(sessionId)).session?.status,
  ).toBe("paused");
});

it("erases a locked session and ignores a late network response", async () => {
  let finished!: (value: unknown) => void;
  mocks.request.mockImplementation(
    () =>
      new Promise((resolve) => {
        finished = resolve;
      }),
  );
  const valid = vi.fn();
  const unsubscribe = sniperCompatibility.onValid(valid);
  await create();
  await sniperCompatibility.startSniper(sessionId);
  mocks.handler?.({ name: "storage-changed", payload: { state: "locked" } });
  finished({ code: 0 });
  await vi.advanceTimersByTimeAsync(0);
  expect((await sniperCompatibility.getSession(sessionId)).session).toBeNull();
  expect(valid).not.toHaveBeenCalled();
  expect(mocks.handler).toBeUndefined();
  unsubscribe();
});
