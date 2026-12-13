import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeEvent } from "./native";
import { installationCompatibility } from "./installationCompatibility";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  handlers: new Set<(event: NativeEvent) => void>(),
}));
vi.mock("./native", () => ({
  invokeNative: mocks.invoke,
  onNativeEvent: (handler: (event: NativeEvent) => void) => {
    mocks.handlers.add(handler);
    return () => mocks.handlers.delete(handler);
  },
}));
beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.handlers.clear();
});
afterEach(() => expect(mocks.handlers.size).toBe(0));
const progress = {
  id: "fixture-job",
  stage: "preparing",
  message: "Preparing",
  downloadedBytes: 0,
  totalBytes: 100,
};
function emit(event: NativeEvent) {
  for (const handler of mocks.handlers) handler(event);
}

it("handles completion that arrives before the native installer response and releases listeners", async () => {
  let started!: (value: unknown) => void;
  mocks.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        started = resolve;
      }),
  );
  const pending = installationCompatibility.installRobloxVersion(
    "MacPlayer",
    "1234567890abcdef",
  );
  emit({
    name: "installation-progress",
    payload: { ...progress, stage: "completed", path: "/fixture/managed" },
  });
  started(progress);
  await expect(pending).resolves.toBe("/fixture/managed");
  expect(mocks.invoke).toHaveBeenCalledWith("installation_manage", {
    action: "install",
    version: "version-1234567890abcdef",
  });
});

it("rejects installer failures without leaking progress subscriptions", async () => {
  mocks.invoke.mockRejectedValue(new Error("Download unavailable"));
  await expect(
    installationCompatibility.installRobloxVersion(
      "WindowsPlayer",
      "1234567890abcdef",
    ),
  ).rejects.toThrow("Download unavailable");
});

it("stops UI updates when the vault locks without deleting an in-progress installation", async () => {
  mocks.invoke.mockResolvedValue(progress);
  const pending = installationCompatibility.installRobloxVersion(
    "MacPlayer",
    "1234567890abcdef",
  );
  const rejected = expect(pending).rejects.toThrow("Unlock Sentra");
  emit({ name: "storage-changed", payload: { state: "locked" } });
  await rejected;
  expect(mocks.invoke.mock.calls).toHaveLength(1);
});

it("does not pretend to support managed Studio downloads", async () => {
  await expect(
    installationCompatibility.installRobloxVersion(
      "MacStudio",
      "1234567890abcdef",
    ),
  ).rejects.toThrow("Managed Studio");
  expect(mocks.invoke).not.toHaveBeenCalled();
});
