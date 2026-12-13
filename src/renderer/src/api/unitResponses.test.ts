import { beforeEach, expect, it, vi } from "vitest";
import { accountFixture } from "../tests/fixtures";
import { authApi } from "./facade/auth";
import { systemApi } from "./facade/system";
import { accountApi } from "./facade/user";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  isTauri: () => true,
}));
beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue(null);
});
it("accepts the JSON null returned by a successful native account save", async () => {
  const original = accountFixture();
  const updated = { ...original, notes: "Updated locally" };
  await expect(
    accountApi.saveAccounts([updated], [original]),
  ).resolves.toBeUndefined();
  expect(mocks.invoke).toHaveBeenCalledWith("accounts_save", {
    accounts: [updated],
    expectedAccounts: [original],
  });
});
it("accepts native unit responses for settings and browser workflows", async () => {
  await expect(systemApi.setSidebarWidth(240)).resolves.toBeUndefined();
  await expect(systemApi.addFavoriteGame("123")).resolves.toBeUndefined();
  await expect(authApi.openBrowserWithAccount("one")).resolves.toBeUndefined();
});
it("still rejects unexpected nonempty success responses", async () => {
  mocks.invoke.mockResolvedValue({ success: false });
  await expect(accountApi.saveAccounts([], [])).rejects.toMatchObject({
    code: "INVALID_RESPONSE",
  });
});
it("preserves save conflicts without reporting success", async () => {
  mocks.invoke.mockRejectedValue({
    code: "CONFLICT",
    message: "Accounts changed",
  });
  await expect(accountApi.saveAccounts([], [])).rejects.toMatchObject({
    code: "CONFLICT",
    message: "Accounts changed",
  });
});
