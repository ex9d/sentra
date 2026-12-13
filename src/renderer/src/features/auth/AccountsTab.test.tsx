import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountFixture } from "@renderer/tests/fixtures";
import { useSelectionStore } from "@renderer/stores/useSelectionStore";
import AccountsTab from "./AccountsTab";
const mocks = vi.hoisted(() => ({
  validate: vi.fn(),
  details: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("@renderer/api", () => ({
  api: {
    getAccountsViewMode: vi.fn().mockResolvedValue("list"),
    setAccountsViewMode: vi.fn().mockResolvedValue(undefined),
    validateCookie: mocks.validate,
    getExtendedUserDetails: mocks.details,
  },
}));
vi.mock("@renderer/lib/rateLimiter", async (original) => ({
  ...(await original<typeof import("@renderer/lib/rateLimiter")>()),
  bulkOperationLimiter: {
    execute: (operation: () => Promise<unknown>) => operation(),
  },
}));
vi.mock("../system/stores/useSnackbarStore", () => ({
  useNotification: () => ({ showNotification: mocks.notify }),
}));
vi.mock("./api/useVoiceSettings", () => ({
  useVoiceSettingsForAccounts: () => ({ statusByAccountId: {} }),
}));
vi.mock("./AccountListView", () => ({
  default: () => <div>Account list</div>,
}));
vi.mock("./AccountGridView", () => ({
  default: () => <div>Account grid</div>,
}));
vi.mock("./Modals/BulkRobloxSettingsModal", () => ({
  BulkRobloxSettingsModal: () => null,
}));
vi.mock("./Modals/ChangeDisplayNameModal", () => ({
  ChangeDisplayNameModal: () => null,
}));
beforeEach(() => {
  useSelectionStore.getState().clearSelection();
  mocks.validate.mockReset();
  mocks.details.mockReset().mockResolvedValue({ isPremium: false });
  mocks.notify.mockReset();
});
afterEach(cleanup);
it("selects only visible results without losing hidden selections, then deselects visible results", async () => {
  const accounts = [
    accountFixture({ id: "alpha", username: "Alpha", displayName: "Alpha" }),
    accountFixture({
      id: "beta",
      userId: "456",
      username: "Beta",
      displayName: "Beta",
    }),
  ];
  useSelectionStore.getState().setSelectedIds(new Set(["alpha"]));
  render(
    <AccountsTab
      accounts={accounts}
      onAccountsChange={vi.fn()}
      allowMultipleInstances={false}
    />,
  );
  fireEvent.change(screen.getByPlaceholderText("Search accounts…"), {
    target: { value: "Beta" },
  });
  expect(
    screen
      .getByRole("checkbox", { name: "Select visible accounts" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  expect(screen.getByText("1 hidden")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Select visible accounts" }),
  );
  expect([...useSelectionStore.getState().selectedIds]).toEqual([
    "alpha",
    "beta",
  ]);
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Select visible accounts" }),
  );
  expect([...useSelectionStore.getState().selectedIds]).toEqual(["alpha"]);
  fireEvent.click(
    screen.getByRole("button", { name: "Clear account selection" }),
  );
  expect(useSelectionStore.getState().selectedIds.size).toBe(0);
});
it("validates each selected account once, finishes automatically, and keeps concurrent edits", async () => {
  const first = Object.freeze(accountFixture({ notes: "original" }));
  const second = accountFixture({
    id: "two",
    userId: "456",
    cookie: "sentra-account:two",
  });
  useSelectionStore.getState().setSelectedIds(new Set([first.id, second.id]));
  let finish!: (user: unknown) => void;
  mocks.validate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const onAccountsChange = vi.fn();
  const view = render(
    <AccountsTab
      accounts={[first, second]}
      onAccountsChange={onAccountsChange}
      allowMultipleInstances={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Validate selected" }));
  await waitFor(() => expect(mocks.validate).toHaveBeenCalledOnce());
  view.rerender(
    <AccountsTab
      accounts={[
        { ...first, notes: "edited while checking", robuxBalance: 17 },
        second,
      ]}
      onAccountsChange={onAccountsChange}
      allowMultipleInstances={false}
    />,
  );
  expect(screen.queryByRole("button", { name: "Stop validation" })).toBeNull();
  useSelectionStore.getState().setSelectedIds(new Set([first.id]));
  mocks.validate.mockResolvedValueOnce({
    id: 456,
    name: "Second",
    displayName: "Second",
  });
  await act(async () =>
    finish({ id: 123, name: "Renamed", displayName: "Renamed" }),
  );
  await waitFor(() => expect(onAccountsChange).toHaveBeenCalledOnce());
  expect(onAccountsChange.mock.calls[0][0][0]).toMatchObject({
    username: "Renamed",
    notes: "edited while checking",
    robuxBalance: 17,
    cookieInvalid: false,
  });
  expect(first.username).toBe("FixtureAccount");
  expect(mocks.validate).toHaveBeenCalledTimes(2);
  expect(mocks.validate.mock.calls.map(([cookie]) => cookie)).toEqual([
    first.cookie,
    second.cookie,
  ]);
  expect(
    screen
      .getByRole("button", { name: "Validate selected" })
      .getAttribute("disabled"),
  ).toBeNull();
  expect(mocks.notify).toHaveBeenCalledWith(
    "Validation complete. 2 valid, 0 invalid.",
    "success",
  );
});
it("stops a rate-limited batch without labelling remaining accounts invalid", async () => {
  const first = accountFixture();
  const second = accountFixture({
    id: "two",
    userId: "456",
    cookie: "sentra-account:two",
  });
  useSelectionStore.getState().setSelectedIds(new Set([first.id, second.id]));
  mocks.validate.mockRejectedValueOnce({ statusCode: 429 });
  const onAccountsChange = vi.fn();
  render(
    <AccountsTab
      accounts={[first, second]}
      onAccountsChange={onAccountsChange}
      allowMultipleInstances={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Validate selected" }));
  await waitFor(() =>
    expect(mocks.notify).toHaveBeenCalledWith(
      "Validation complete. 0 valid, 0 invalid, 1 could not be checked, 1 not checked.",
      "warning",
    ),
  );
  expect(mocks.validate).toHaveBeenCalledOnce();
  expect(onAccountsChange).not.toHaveBeenCalled();
});
it("clears both account search and status filters from the empty state", async () => {
  render(
    <AccountsTab
      accounts={[accountFixture()]}
      onAccountsChange={vi.fn()}
      allowMultipleInstances={false}
    />,
  );
  const search = screen.getByPlaceholderText("Search accounts…");
  fireEvent.change(search, { target: { value: "no-match" } });
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(search).toHaveProperty("value", "");
  expect(screen.getByText("Account list")).toBeTruthy();
});
