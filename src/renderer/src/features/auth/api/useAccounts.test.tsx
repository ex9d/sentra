import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountFixture } from "@renderer/tests/fixtures";
import { queryKeys } from "@shared/queryKeys";
import { useAccountsManager } from "./useAccounts";
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("@renderer/api", () => ({
  api: { getAccounts: mocks.get, saveAccounts: mocks.save },
}));
vi.mock("@renderer/features/system/stores/useSnackbarStore", () => ({
  useNotification: () => ({ showNotification: mocks.notify }),
}));
let queries: QueryClient;
beforeEach(() => {
  queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queries.setQueryData(queryKeys.accounts.list(), []);
  mocks.get.mockReset().mockResolvedValue([]);
  mocks.save.mockReset();
  mocks.notify.mockReset();
});
afterEach(() => {
  cleanup();
  queries.clear();
});
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queries}>{children}</QueryClientProvider>
);
it("does not resolve account addition until the native save completes", async () => {
  let finish!: () => void;
  mocks.save.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  const done = vi.fn();
  let addition!: Promise<void>;
  act(() => {
    addition = result.current.addAccount(accountFixture()).then(done);
  });
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(done).not.toHaveBeenCalled();
  expect(mocks.save).toHaveBeenCalledWith([accountFixture()], []);
  await act(async () => {
    finish();
    await addition;
  });
  expect(done).toHaveBeenCalledOnce();
});
it("rejects a failed persistence operation and reloads the actual account list", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.save.mockRejectedValueOnce(new Error("Disk write failed"));
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  await act(async () => {
    await expect(result.current.addAccount(accountFixture())).rejects.toThrow(
      "Disk write failed",
    );
  });
  await waitFor(() => expect(result.current.accounts).toEqual([]));
  expect(mocks.notify).toHaveBeenCalledWith("Disk write failed", "error");
});
it("prevents duplicate Roblox user IDs even if the local account IDs differ", async () => {
  queries.setQueryData(queryKeys.accounts.list(), [accountFixture()]);
  mocks.get.mockResolvedValue([accountFixture()]);
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  await expect(
    result.current.addAccount(accountFixture({ id: "different-local-id" })),
  ).rejects.toThrow("Account already saved");
  expect(mocks.save).not.toHaveBeenCalled();
});
it("refreshes a matching sign-in while preserving local IDs, ordering and native metadata", async () => {
  const before = accountFixture({
    id: "legacy-local-id",
    notes: "edited in another window",
    cookieInvalid: true,
    robuxBalance: 900,
    isPremium: true,
  });
  const saved = { ...before, favourite: true, customSetting: { value: 4 } };
  const other = accountFixture({
    id: "other",
    userId: "456",
    notes: "untouched",
  });
  queries.setQueryData(queryKeys.accounts.list(), [
    { ...before, notes: "stale renderer note" },
    other,
  ]);
  mocks.get.mockResolvedValue([other, saved]);
  mocks.save.mockImplementation(async (accounts) => {
    mocks.get.mockResolvedValue(accounts);
  });
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  let imported;
  await act(async () => {
    imported = await result.current.addAccount(
      accountFixture({
        id: "123",
        cookie: "sentra-session:new-login",
        username: "VerifiedRename",
        displayName: "Verified display",
        notes: "",
        robuxBalance: 0,
      }),
      { mode: "refresh" },
    );
  });
  expect(imported).toEqual({
    kind: "updated",
    accountId: "legacy-local-id",
    displayName: "Verified display",
  });
  expect(mocks.save).toHaveBeenCalledWith(
    [
      other,
      {
        ...saved,
        cookie: "sentra-session:new-login",
        cookieInvalid: false,
        username: "VerifiedRename",
        displayName: "Verified display",
      },
    ],
    [other, saved],
  );
  await waitFor(() =>
    expect(result.current.accounts.map((account) => account.id)).toEqual([
      "other",
      "legacy-local-id",
    ]),
  );
});
it("keeps the saved sign-in and metadata when a refresh cannot be persisted", async () => {
  const saved = accountFixture({
    id: "local-id",
    notes: "keep me",
    cookieInvalid: true,
  });
  queries.setQueryData(queryKeys.accounts.list(), [saved]);
  mocks.get.mockResolvedValue([saved]);
  mocks.save.mockRejectedValueOnce(new Error("Disk write failed"));
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  await act(async () => {
    await expect(
      result.current.addAccount(
        accountFixture({ cookie: "sentra-session:replacement" }),
        { mode: "refresh" },
      ),
    ).rejects.toThrow("Disk write failed");
  });
  expect(result.current.accounts).toEqual([saved]);
  expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(
    "The sign-in could not be saved. Try again.",
    "error",
  );
});
it("never changes another Roblox user when refresh is selected", async () => {
  const saved = accountFixture({ id: "same-local-id", userId: "123" });
  mocks.get.mockResolvedValue([saved]);
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  await act(async () => {
    await expect(
      result.current.addAccount(
        accountFixture({ id: "same-local-id", userId: "999" }),
        { mode: "refresh" },
      ),
    ).rejects.toThrow("No saved account matches");
  });
  expect(mocks.save).not.toHaveBeenCalled();
});
it("does not refresh a replacement row from an outdated account menu", async () => {
  const saved = accountFixture({ id: "replacement-local-id" });
  mocks.get.mockResolvedValue([saved]);
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  await act(async () => {
    await expect(
      result.current.addAccount(
        accountFixture({ cookie: "sentra-session:replacement" }),
        { mode: "refresh", expectedAccountId: "removed-local-id" },
      ),
    ).rejects.toThrow("The selected account changed");
  });
  expect(mocks.save).not.toHaveBeenCalled();
});
it("reads the native list when each queued import runs, retaining concurrent edits and additions", async () => {
  let stored: ReturnType<typeof accountFixture>[] = [];
  mocks.get.mockImplementation(async () => structuredClone(stored));
  let finishFirst!: () => void;
  const firstSave = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  let saves = 0;
  mocks.save.mockImplementation(async (accounts) => {
    if (++saves === 1) {
      await firstSave;
      stored = [{ ...accounts[0], notes: "edited during queue" }];
    } else stored = structuredClone(accounts);
  });
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  let first!: ReturnType<typeof result.current.addAccount>;
  let second!: ReturnType<typeof result.current.addAccount>;
  act(() => {
    first = result.current.addAccount(accountFixture());
    second = result.current.addAccount(
      accountFixture({ id: "two", userId: "456" }),
    );
  });
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  await act(async () => {
    finishFirst();
    await Promise.all([first, second]);
  });
  expect(stored).toHaveLength(2);
  expect(stored[0].notes).toBe("edited during queue");
  expect(stored[1].userId).toBe("456");
});
it("does not persist an import cancelled while the native account list is being read", async () => {
  const controller = new AbortController();
  let finishRead!: (accounts: ReturnType<typeof accountFixture>[]) => void;
  mocks.get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  const { result } = renderHook(() => useAccountsManager(), { wrapper });
  let promise!: ReturnType<typeof result.current.addAccount>;
  act(() => {
    promise = result.current.addAccount(accountFixture(), {
      signal: controller.signal,
    });
  });
  await waitFor(() => expect(finishRead).toBeTypeOf("function"));
  await act(async () => {
    controller.abort();
    finishRead([]);
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });
  expect(mocks.save).not.toHaveBeenCalled();
});
