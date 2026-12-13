import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GeneratorTab } from "./GeneratorTab";
import { useNotificationTrayStore } from "../system/stores/useNotificationTrayStore";

const config = {
  usernamePrefix: "sentra_",
  passwordLength: 16,
  includeSpecialChars: true,
  multiGenerateCount: 1,
  autoSwapBrowser: false,
};
const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
  config: vi.fn(),
  accounts: vi.fn(),
  pending: vi.fn(),
  pendingListeners: new Set<() => void>(),
  discard: vi.fn(),
  password: vi.fn(),
}));
vi.mock("@renderer/api", () => ({
  api: {
    generator: {
      getConfig: mocks.config,
      getAccounts: mocks.accounts,
      updateConfig: mocks.update,
      createAccount: mocks.create,
      hasPendingSignup: mocks.pending,
      subscribePendingSignup: (listener: () => void) => {
        mocks.pendingListeners.add(listener);
        return () => {
          mocks.pendingListeners.delete(listener);
        };
      },
      discardPendingSignup: mocks.discard,
      getPassword: mocks.password,
    },
  },
}));
beforeEach(() => {
  useNotificationTrayStore.getState().clearAll();
  mocks.update.mockReset().mockResolvedValue({ success: true });
  mocks.create.mockReset().mockResolvedValue({ success: true });
  mocks.config.mockReset().mockResolvedValue({ success: true, config });
  mocks.accounts.mockReset().mockResolvedValue({ accounts: [] });
  mocks.pending.mockReset().mockReturnValue(false);
  mocks.discard.mockReset().mockImplementation(() => {
    mocks.pending.mockReturnValue(false);
    for (const listener of mocks.pendingListeners) listener();
  });
  mocks.password.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
async function ready() {
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Generate (1)" })
        .disabled,
    ).toBe(false),
  );
}
it("keeps settings open with a visible save error, then closes after a successful retry", async () => {
  mocks.update.mockRejectedValueOnce(new Error("Settings could not be saved"));
  render(<GeneratorTab />);
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Generator settings" }));
  expect(
    screen.queryByText(/Signup forms are filled automatically/),
  ).toBeNull();
  expect(
    screen.getByLabelText(/^Account owner's birth date \(optional\)/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() =>
    expect(useNotificationTrayStore.getState().notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "error",
          message: "Settings could not be saved",
        }),
      ]),
    ),
  );
  expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull(),
  );
});
it("persists automation settings before opening signup and never opens it after save failure", async () => {
  mocks.update.mockRejectedValueOnce(new Error("Storage unavailable"));
  render(<GeneratorTab />);
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Generate (1)" }));
  await waitFor(() =>
    expect(
      useNotificationTrayStore
        .getState()
        .notifications.some((item) => item.message === "Storage unavailable"),
    ).toBe(true),
  );
  expect(mocks.create).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Generate (1)" })).toBeTruthy(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Generate (1)" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
  expect(useNotificationTrayStore.getState().notifications).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        title: "Roblox sign-up",
        message:
          "Enter your birth date in Roblox, or save it in Generator settings for autofill. Complete verification if prompted.",
      }),
    ]),
  );
  expect(mocks.update.mock.invocationCallOrder[1]).toBeLessThan(
    mocks.create.mock.invocationCallOrder[0],
  );
});

it("offers a one-account save retry after failure without resaving settings or continuing the batch", async () => {
  mocks.create
    .mockImplementationOnce(async () => {
      mocks.pending.mockReturnValue(true);
      throw new Error("Disk is full");
    })
    .mockImplementationOnce(async () => {
      mocks.pending.mockReturnValue(false);
      return { success: true };
    });
  render(<GeneratorTab />);
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "5" }));
  fireEvent.click(screen.getByRole("button", { name: "Generate (5)" }));
  await screen.findByRole("button", { name: "Retry account save" });
  expect(screen.getByRole("alert").textContent).toContain("Disk is full");
  expect(
    screen.getByText(/A completed signup is waiting to be saved/),
  ).toBeTruthy();
  expect(mocks.create).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Retry account save" }));
  await screen.findByRole("button", { name: "Generate (5)" });
  expect(mocks.create).toHaveBeenCalledTimes(2);
  expect(mocks.update).toHaveBeenCalledOnce();
});

it("retains pending signup across remount and requires confirmation to discard the retry", async () => {
  mocks.pending.mockReturnValue(true);
  const confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  const initial = render(<GeneratorTab />);
  expect(
    screen.getByRole("button", { name: "Retry account save" }),
  ).toBeTruthy();
  initial.unmount();
  render(<GeneratorTab />);
  fireEvent.click(screen.getByRole("button", { name: "Discard pending save" }));
  expect(mocks.discard).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Retry account save" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Discard pending save" }));
  expect(mocks.discard).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledTimes(2);
  await ready();
});

it("shows failed history loading rather than an empty history and supports retry", async () => {
  mocks.accounts.mockRejectedValueOnce(new Error("History unavailable"));
  render(<GeneratorTab />);
  await screen.findByRole("button", { name: "Retry history" });
  expect(
    screen.queryByText(
      "Your completed signups will appear here and in Accounts.",
    ),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry history" }));
  await screen.findByText(
    "Your completed signups will appear here and in Accounts.",
  );
});

it("blocks generation until settings load succeeds and does not offer unsaved password copying", async () => {
  mocks.config.mockRejectedValueOnce(new Error("Settings unavailable"));
  mocks.accounts.mockResolvedValue({
    accounts: [{ id: "one", username: "Fixture", createdAt: 1000 }],
  });
  render(<GeneratorTab />);
  await screen.findByRole("button", { name: "Retry settings" });
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Generate (1)" })
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Generate (1)" }));
  expect(mocks.create).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /copy.*password/i })).toBeNull();
  expect(screen.queryByText(/Generated passwords are not saved/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry settings" }));
  await ready();
});
