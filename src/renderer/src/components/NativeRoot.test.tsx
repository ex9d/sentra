import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeEvent } from "../api/native";
import { createNativeStore } from "../stores/nativeStore";
import { bootstrapFixture } from "../tests/fixtures";
import NativeRoot from "./NativeRoot";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  stop: vi.fn(),
  handler: undefined as ((event: NativeEvent) => void) | undefined,
}));
vi.mock("../api/native", () => ({
  invokeNative: mocks.invoke,
  isDesktop: () => true,
  onNativeEvent: (handler: (event: NativeEvent) => void) => {
    mocks.handler = handler;
    return mocks.stop;
  },
}));
afterEach(cleanup);
beforeEach(() => {
  mocks.invoke.mockReset();
});
function mount() {
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const store = createNativeStore();
  const view = render(
    <Provider store={store}>
      <QueryClientProvider client={queries}>
        <NativeRoot>
          <h1>Private account list</h1>
        </NativeRoot>
      </QueryClientProvider>
    </Provider>,
  );
  return { ...view, queries, store };
}
it("gates account views until native storage is unlocked", async () => {
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "bootstrap" ? bootstrapFixture("locked") : [],
  );
  const view = mount();
  await screen.findByText("Enter PIN");
  expect(screen.queryByText("Private account list")).toBeNull();
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "bootstrap" ? bootstrapFixture() : [],
  );
  for (const [index, digit] of [..."123456"].entries()) {
    fireEvent.change(screen.getByLabelText(`PIN digit ${index + 1}`), {
      target: { value: digit },
    });
  }
  await screen.findByText("Private account list");
  expect(mocks.invoke).toHaveBeenCalledWith("vault_unlock", {
    password: "123456",
  });
  view.unmount();
  expect(mocks.stop).toHaveBeenCalled();
});
it("clears query data and hides accounts when the vault locks", async () => {
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "bootstrap" ? bootstrapFixture() : [],
  );
  const { queries, store } = mount();
  await screen.findByText("Private account list");
  queries.setQueryData(["secret-fixture"], { username: "private" });
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "bootstrap" ? bootstrapFixture("locked") : [],
  );
  act(() =>
    mocks.handler?.({
      name: "storage-changed",
      payload: bootstrapFixture("locked").storage,
    }),
  );
  await screen.findByText("Enter PIN");
  expect(queries.getQueryData(["secret-fixture"])).toBeUndefined();
  expect(store.getState().runtime.sessions).toEqual([]);
});
it("a stale bootstrap cannot unlock the UI after a newer lock event", async () => {
  let complete!: (value: unknown) => void;
  mocks.invoke.mockImplementation((command: string) =>
    command === "bootstrap"
      ? Promise.resolve(bootstrapFixture())
      : new Promise((resolve) => {
          complete = resolve;
        }),
  );
  const { store } = mount();
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("sessions_get", {}),
  );
  mocks.invoke.mockResolvedValue(bootstrapFixture("locked"));
  act(() =>
    mocks.handler?.({
      name: "storage-changed",
      payload: bootstrapFixture("locked").storage,
    }),
  );
  await screen.findByText("Enter PIN");
  await act(async () => complete([]));
  expect(store.getState().runtime.bootstrap?.storage.state).not.toBe("ready");
  expect(screen.queryByText("Private account list")).toBeNull();
});
it("loads the lock screen when a lock event precedes the first bootstrap", async () => {
  let complete!: (value: unknown) => void;
  mocks.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  mocks.invoke.mockResolvedValue(bootstrapFixture("locked"));
  const { store } = mount();
  act(() =>
    mocks.handler?.({
      name: "storage-changed",
      payload: bootstrapFixture("locked").storage,
    }),
  );
  await screen.findByText("Enter PIN");
  await act(async () => complete(bootstrapFixture()));
  expect(store.getState().runtime.bootstrap?.storage.state).toBe("locked");
  expect(mocks.invoke).not.toHaveBeenCalledWith("sessions_get", {});
  expect(screen.queryByText("Private account list")).toBeNull();
});
it("explains recovery without resetting damaged configuration", async () => {
  mocks.invoke.mockResolvedValue(bootstrapFixture("recovery"));
  mount();
  await screen.findByText("Your configuration needs attention");
  expect(screen.getByText(/Nothing has been reset/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Start fresh" })).toBeNull();
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "config_write"),
  ).toBe(false);
});

it("offers a fresh start instead of a password when the configuration is missing", async () => {
  const recovery = bootstrapFixture("recovery");
  recovery.storage.canStartFresh = true;
  recovery.storage.protected = false;
  recovery.storage.notice = "The active configuration is missing.";
  let current = recovery;
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "bootstrap") return current;
    if (command === "config_recover") {
      current = bootstrapFixture();
      current.storage.protected = false;
      return current.storage;
    }
    return [];
  });
  mount();
  await screen.findByRole("button", { name: "Start fresh" });
  expect(screen.queryByText("Enter PIN")).toBeNull();
  expect(
    screen.getByText(/Renamed folders and older backups stay untouched/),
  ).toBeTruthy();
  expect(mocks.invoke).not.toHaveBeenCalledWith(
    "config_recover",
    expect.anything(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Start fresh" }));
  await screen.findByText("Private account list");
  expect(mocks.invoke).toHaveBeenCalledWith("config_recover", {
    action: "fresh",
    path: undefined,
  });
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "vault_unlock"),
  ).toBe(false);
});

it("rechecks the backing file on focus and removes a stale PIN prompt", async () => {
  const recovery = bootstrapFixture("recovery");
  recovery.storage.protected = false;
  recovery.storage.canStartFresh = true;
  let current = bootstrapFixture("locked");
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "bootstrap") return current;
    if (command === "vault_status") return current.storage;
    return [];
  });
  const { queries } = mount();
  await screen.findByText("Enter PIN");
  queries.setQueryData(["old-data"], "private fixture");
  current = recovery;
  fireEvent(window, new Event("focus"));
  await screen.findByRole("button", { name: "Start fresh" });
  expect(screen.queryByText("Enter PIN")).toBeNull();
  expect(queries.getQueryData(["old-data"])).toBeUndefined();
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "vault_unlock"),
  ).toBe(false);
});

it("does not replace recovery with a late focus status response", async () => {
  let current = bootstrapFixture("locked");
  let complete!: (value: unknown) => void;
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "bootstrap") return current;
    if (command === "vault_status")
      return new Promise((resolve) => {
        complete = resolve;
      });
    return [];
  });
  mount();
  await screen.findByText("Enter PIN");
  fireEvent(window, new Event("focus"));
  current = bootstrapFixture("recovery");
  current.storage.canStartFresh = true;
  act(() =>
    mocks.handler?.({ name: "storage-changed", payload: current.storage }),
  );
  await screen.findByRole("button", { name: "Start fresh" });
  await act(async () => complete(bootstrapFixture("locked").storage));
  expect(screen.queryByText("Enter PIN")).toBeNull();
  expect(screen.getByRole("button", { name: "Start fresh" })).toBeTruthy();
});
