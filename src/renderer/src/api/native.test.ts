import { beforeEach, describe, expect, it, vi } from "vitest";
import { invokeNative, onNativeEvent, subscribeSafely } from "./native";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(),
  listen: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  isTauri: mocks.isTauri,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
beforeEach(() => {
  mocks.isTauri.mockReturnValue(true);
});
describe("native command boundary", () => {
  it("does not silently substitute browser storage for the desktop", async () => {
    mocks.isTauri.mockReturnValue(false);
    await expect(invokeNative("accounts_get", {})).rejects.toMatchObject({
      code: "DESKTOP_REQUIRED",
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it("preserves structured native errors", async () => {
    mocks.invoke.mockRejectedValue({
      code: "LOCKED",
      message: "Unlock the account vault",
    });
    await expect(invokeNative("accounts_get", {})).rejects.toMatchObject({
      code: "LOCKED",
      message: "Unlock the account vault",
    });
  });
  it("passes only the typed command and its arguments", async () => {
    mocks.invoke.mockResolvedValue({ kind: "target" });
    await invokeNative("target_parse", { input: "123" });
    expect(mocks.invoke).toHaveBeenCalledWith("target_parse", { input: "123" });
  });
  it("passes optional generated-account metadata using the Tauri argument spelling", async () => {
    mocks.invoke.mockResolvedValue(null);
    await invokeNative("accounts_save", {
      accounts: [],
      expectedAccounts: [],
      generatedAccountId: "fixture",
    });
    expect(mocks.invoke).toHaveBeenCalledWith("accounts_save", {
      accounts: [],
      expectedAccounts: [],
      generatedAccountId: "fixture",
    });
  });
});
describe("event lifecycle", () => {
  it("disposes listeners whose registration finishes after unmount", async () => {
    let finish!: (unlisten: () => void) => void;
    let deliver!: (value: string) => void;
    const unlisten = vi.fn();
    const handler = vi.fn();
    const stop = subscribeSafely<string>((callback) => {
      deliver = callback;
      return new Promise((resolve) => {
        finish = resolve;
      });
    }, handler);
    stop();
    stop();
    deliver("late event");
    finish(unlisten);
    await Promise.resolve();
    expect(handler).not.toHaveBeenCalled();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
  it("subscribes to lag resynchronization and cleans both channels", async () => {
    const disposers = [vi.fn(), vi.fn()];
    mocks.listen.mockImplementation((channel: string) =>
      Promise.resolve(disposers[channel === "sentra://event" ? 0 : 1]),
    );
    const handler = vi.fn();
    const stop = onNativeEvent(handler);
    await Promise.resolve();
    const resync = mocks.listen.mock.calls.find(
      ([channel]) => channel === "sentra://resync",
    );
    resync![1]({ payload: null });
    expect(handler).toHaveBeenCalledWith({ name: "resync", payload: null });
    stop();
    stop();
    expect(disposers[0]).toHaveBeenCalledTimes(1);
    expect(disposers[1]).toHaveBeenCalledTimes(1);
  });
  it("reports registration errors without unhandled rejections", async () => {
    const failed = vi.fn();
    subscribeSafely(
      () => Promise.reject(new Error("offline")),
      vi.fn(),
      failed,
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ message: "offline" }),
    );
  });
});
