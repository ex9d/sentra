import { beforeEach, expect, it, vi } from "vitest";
import { authApi } from "./facade/auth";
import { systemApi } from "./facade/system";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("./native", async (original) => ({
  ...(await original<typeof import("./native")>()),
  invokeNative: mocks.invoke,
}));
beforeEach(() => {
  mocks.invoke.mockReset();
});
it("opens an account browser by ID without exporting its credential", async () => {
  mocks.invoke.mockResolvedValue(undefined);
  await authApi.openBrowserWithAccount(
    "fixture",
    "https://www.roblox.com/home",
  );
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("roblox_browser", {
    accountId: "fixture",
    url: "https://www.roblox.com/home",
  });
});
it("preserves native browser errors rather than declaring success", async () => {
  const error = new Error("Cookie readback failed");
  mocks.invoke.mockRejectedValue(error);
  await expect(authApi.openBrowserWithAccount("fixture")).rejects.toBe(error);
});
it("carries custom dimensions through the facade to the native window command", async () => {
  mocks.invoke.mockResolvedValue({ success: true, message: "Arranged" });
  await systemApi.tileGameWindows({
    pattern: "grid",
    spacing: 12,
    columns: 3,
    width: 640,
    height: 480,
  });
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("window_command", {
    action: "tile",
    pattern: "grid",
    spacing: 12,
    columns: 3,
    width: 640,
    height: 480,
  });
});
