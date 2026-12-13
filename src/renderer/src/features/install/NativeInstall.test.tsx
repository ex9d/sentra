import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { settingsFixture } from "@renderer/tests/fixtures";
import { useSnackbarStore } from "@renderer/features/system/stores/useSnackbarStore";
import { useInstallationsStore } from "./stores/useInstallationsStore";
import NativeInstall from "./NativeInstall";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", async (original) => ({
  ...(await original<typeof import("@renderer/api/native")>()),
  invokeNative: mocks.invoke,
  onNativeEvent: () => () => {},
}));
vi.mock("@renderer/api/platform", () => ({ platform: { isMac: true } }));
const installations = [
  {
    path: "/fixture/system",
    version: "version-system",
    binaryType: "MacPlayer",
    exePath: "/fixture/system/Player",
    managed: false,
  },
  {
    path: "/fixture/managed",
    version: "version-managed",
    binaryType: "MacPlayer",
    exePath: "/fixture/managed/Player",
    managed: true,
  },
];
beforeEach(() => {
  localStorage.clear();
  useInstallationsStore.setState(useInstallationsStore.getInitialState(), true);
  useSnackbarStore.getState().clearAll();
  mocks.invoke
    .mockReset()
    .mockImplementation(
      async (command: string, args: Record<string, unknown>) => {
        if (command === "installation_command" && args.action === "list")
          return installations;
        if (command === "installation_command" && args.action === "getFlags")
          return {};
        if (command === "installation_versions")
          return [
            { binaryType: "MacPlayer", upload: "version-1234567890abcdef" },
          ];
        if (command === "file_pick") return "/fixture/chosen";
        if (command === "config_read") return settingsFixture();
        return undefined;
      },
    );
});
afterEach(cleanup);
function mount() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NativeInstall />
    </QueryClientProvider>,
  );
}
async function options(version: string) {
  fireEvent.click(
    await screen.findByRole("button", {
      name: `Options for Player ${version}`,
    }),
  );
}
it("renders the original cards and opens the original installation dialog", async () => {
  mount();
  expect(
    await screen.findByRole("article", { name: "Player version-system" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("article", { name: "Player version-managed" }),
  ).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Launch" })).toHaveLength(2);
  expect(screen.queryByLabelText("Version upload identifier")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "New Installation" }));
  expect(
    await screen.findByRole("dialog", { name: "New Installation" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Auto Install" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Custom Path" })).toBeTruthy();
  expect(screen.getByLabelText("Installation name")).toBeTruthy();
});
it("selects custom paths with the native picker and never downloads into arbitrary folders", async () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "New Installation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Custom Path" }));
  fireEvent.change(screen.getByLabelText("Installation name"), {
    target: { value: "Chosen Player" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Choose Roblox Installation Folder" }),
  );
  await screen.findByText("/fixture/chosen");
  fireEvent.click(screen.getByRole("button", { name: "Add Installation" }));
  await waitFor(() =>
    expect(useInstallationsStore.getState().installations).toEqual([
      expect.objectContaining({
        path: "/fixture/chosen",
        name: "Chosen Player",
      }),
    ]),
  );
  expect(mocks.invoke).toHaveBeenCalledWith("file_pick", {
    purpose: "installation",
  });
  expect(
    mocks.invoke.mock.calls.some(
      ([command]) => command === "installation_manage",
    ),
  ).toBe(false);
});
it("sends launch and reveal actions to separate native commands", async () => {
  mount();
  const card = await screen.findByRole("article", {
    name: "Player version-system",
  });
  fireEvent.click(within(card).getByRole("button", { name: "Launch" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("installation_command", {
      action: "launch",
      path: "/fixture/system",
    }),
  );
  await options("version-system");
  fireEvent.click(screen.getByRole("menuitem", { name: "Open Location" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("installation_command", {
      action: "open",
      path: "/fixture/system",
    }),
  );
});
it("retains the original flag editor and saves typed flags to Rust", async () => {
  mount();
  await options("version-system");
  fireEvent.click(screen.getByRole("menuitem", { name: "Customize" }));
  await screen.findByRole("dialog", { name: "Customize Installation" });
  await screen.findByText("No flags configured");
  fireEvent.change(screen.getByPlaceholderText("Flag Name"), {
    target: { value: "FFlagFixture" },
  });
  fireEvent.change(screen.getByPlaceholderText("Value"), {
    target: { value: "true" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add flag" }));
  fireEvent.click(screen.getByRole("button", { name: "Save FFlags" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("installation_command", {
      action: "setFlags",
      path: "/fixture/system",
      flags: { FFlagFixture: true },
    }),
  );
});
it("requires confirmation and keeps the card if native removal fails", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(
    async (command: string, args: Record<string, unknown>) => {
      if (command === "installation_manage")
        throw new Error("Close this Roblox version before removing it");
      return invoke(command, args);
    },
  );
  mount();
  await options("version-system");
  expect(
    (screen.getByRole("menuitem", { name: "Delete" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await options("version-managed");
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Delete Installation",
  });
  expect(
    mocks.invoke.mock.calls.some(
      ([command]) => command === "installation_manage",
    ),
  ).toBe(false);
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("installation_manage", {
      action: "remove",
      path: "/fixture/managed",
    }),
  );
  await waitFor(() =>
    expect(useSnackbarStore.getState().notifications.at(-1)?.message).toContain(
      "Close this Roblox",
    ),
  );
  expect(
    screen.getByRole("article", { name: "Player version-managed" }),
  ).toBeTruthy();
});
