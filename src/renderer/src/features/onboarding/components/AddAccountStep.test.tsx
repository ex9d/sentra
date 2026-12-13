import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AddAccountStep from "./AddAccountStep";
const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  validate: vi.fn(),
  get: vi.fn(),
  avatar: vi.fn(),
  details: vi.fn(),
  save: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("@renderer/api", () => ({
  api: {
    openRobloxLoginWindow: mocks.login,
    validateCookie: mocks.validate,
    getAccounts: mocks.get,
    getAvatarUrl: mocks.avatar,
    getExtendedUserDetails: mocks.details,
    saveAccounts: mocks.save,
  },
}));
vi.mock("@renderer/features/system/stores/useSnackbarStore", () => ({
  useNotification: () => ({ showNotification: mocks.notify }),
}));
let queries: QueryClient;
beforeEach(() => {
  queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mocks.login.mockReset().mockResolvedValue("sentra-session:captured-login");
  mocks.validate.mockReset().mockResolvedValue({
    id: 123,
    name: "Verified",
    displayName: "Verified display",
  });
  mocks.get.mockReset().mockResolvedValue([]);
  mocks.avatar.mockReset().mockResolvedValue("");
  mocks.details.mockReset().mockResolvedValue({ isPremium: true });
  mocks.save.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  queries.clear();
});
function mount(onAccountAdded = vi.fn(), onSkip = vi.fn()) {
  return {
    ...render(
      <QueryClientProvider client={queries}>
        <AddAccountStep onAccountAdded={onAccountAdded} onSkip={onSkip} />
      </QueryClientProvider>,
    ),
    onAccountAdded,
    onSkip,
  };
}
it("accepts native browser-login handles and waits for persistence before continuing", async () => {
  let completeSave!: () => void;
  mocks.save.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        completeSave = resolve;
      }),
  );
  const { onAccountAdded } = mount();
  fireEvent.click(screen.getByRole("button", { name: "Open Roblox Login" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.validate).toHaveBeenCalledWith("sentra-session:captured-login");
  expect(mocks.save.mock.calls[0][0][0]).toMatchObject({
    id: "123",
    userId: "123",
    cookie: "sentra-session:captured-login",
    importedVia: "browser",
  });
  expect(screen.queryByText("Account Added!")).toBeNull();
  expect(onAccountAdded).not.toHaveBeenCalled();
  await act(async () => completeSave());
  await screen.findByText("Account Added!");
  await waitFor(() => expect(onAccountAdded).toHaveBeenCalledOnce());
});
it("keeps a failed native save on the onboarding step", async () => {
  mocks.save.mockRejectedValueOnce(new Error("Disk write failed"));
  const { onAccountAdded } = mount();
  fireEvent.click(screen.getByRole("button", { name: "Open Roblox Login" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    expect.stringContaining("Could not save the account"),
  );
  expect(screen.queryByText("Account Added!")).toBeNull();
  expect(onAccountAdded).not.toHaveBeenCalled();
});
it("does not import a late browser-login result after Skip for now", async () => {
  let finishLogin!: (credential: string) => void;
  mocks.login.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finishLogin = resolve;
      }),
  );
  const { onAccountAdded, onSkip } = mount();
  fireEvent.click(screen.getByRole("button", { name: "Open Roblox Login" }));
  fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
  await act(async () => finishLogin("sentra-session:late-login"));
  expect(onSkip).toHaveBeenCalledOnce();
  expect(mocks.validate).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(onAccountAdded).not.toHaveBeenCalled();
});
it("cancels the delayed completion callback when the saved step is unmounted", async () => {
  const { unmount, onAccountAdded } = mount();
  fireEvent.click(screen.getByRole("button", { name: "Open Roblox Login" }));
  await screen.findByText("Account Added!");
  unmount();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 550));
  });
  expect(onAccountAdded).not.toHaveBeenCalled();
});
