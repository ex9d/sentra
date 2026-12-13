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
import type { InstallationProgress, NativeEvent } from "@renderer/api/native";
import ManagedInstallPanel from "./ManagedInstallPanel";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  stop: vi.fn(),
  handler: undefined as ((event: NativeEvent) => void) | undefined,
}));
vi.mock("@renderer/api/native", () => ({
  invokeNative: mocks.invoke,
  onNativeEvent: (handler: (event: NativeEvent) => void) => {
    mocks.handler = handler;
    return mocks.stop;
  },
}));
vi.mock("@renderer/features/watcher/NativePanels", () => ({
  nativeButton: "",
  nativeInput: "",
}));
afterEach(cleanup);
beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.stop.mockReset();
});

function mount() {
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    ...render(
      <QueryClientProvider client={queries}>
        <ManagedInstallPanel publishedVersion="version-0123456789abcdef" />
      </QueryClientProvider>,
    ),
    queries,
  };
}

function progressFixture(
  stage: InstallationProgress["stage"] = "downloading",
): InstallationProgress {
  return {
    id: "install-fixture",
    stage,
    message:
      stage === "completed" ? "Installation complete" : "Downloading package",
    package: 1,
    totalPackages: 2,
    downloadedBytes: 100,
    totalBytes: 200,
    path: null,
  };
}

it("submits the selected official version through the native installer", async () => {
  mocks.invoke.mockResolvedValue(null);
  mount();
  fireEvent.click(
    screen.getByRole("button", { name: "Use published release" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Install" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("installation_manage", {
      action: "install",
      version: "version-0123456789abcdef",
    }),
  );
});

it("keeps progress events newer than an outstanding status request", async () => {
  let complete!: (value: null) => void;
  mocks.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const view = mount();
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("installation_manage", {
      action: "status",
    }),
  );
  act(() =>
    mocks.handler?.({
      name: "installation-progress",
      payload: progressFixture(),
    }),
  );
  await screen.findByRole("progressbar", { name: "Package download" });
  await act(async () => complete(null));
  expect(screen.getByText("Downloading package")).toBeTruthy();
  expect(
    (screen.getByLabelText("Version upload identifier") as HTMLInputElement)
      .disabled,
  ).toBe(true);
  view.unmount();
  expect(mocks.stop).toHaveBeenCalledOnce();
});

it("cancels by installation identity and refreshes discovery after completion", async () => {
  mocks.invoke.mockResolvedValue(progressFixture());
  const { queries } = mount();
  const invalidate = vi.spyOn(queries, "invalidateQueries");
  fireEvent.click(
    await screen.findByRole("button", { name: "Cancel installation" }),
  );
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("installation_manage", {
      action: "cancel",
      id: "install-fixture",
    }),
  );
  act(() =>
    mocks.handler?.({
      name: "installation-progress",
      payload: progressFixture("completed"),
    }),
  );
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["native", "installations"],
  });
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Cancel installation" }),
    ).toBeNull(),
  );
});

it("shows backend status errors rather than implying readiness", async () => {
  mocks.invoke.mockRejectedValue(new Error("Installer unavailable"));
  mount();
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Installer unavailable",
  );
});

it("refreshes native progress when a closed installation dialog is reopened", async () => {
  mocks.invoke.mockResolvedValue(progressFixture());
  const first = mount();
  await screen.findByText("Downloading package");
  first.queries.setQueryDefaults(["native", "installation-progress"], {
    staleTime: 60_000,
  });
  first.unmount();
  mocks.invoke.mockResolvedValue(progressFixture("completed"));
  render(
    <QueryClientProvider client={first.queries}>
      <ManagedInstallPanel />
    </QueryClientProvider>,
  );
  await screen.findByText("Installation complete");
  expect(
    screen.queryByRole("button", { name: "Cancel installation" }),
  ).toBeNull();
});
