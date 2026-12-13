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
import {
  accountFixture,
  bootstrapFixture,
  settingsFixture,
} from "@renderer/tests/fixtures";
import { settingsSchema } from "@shared/ipc-schemas/system";
import { useInstallationsStore } from "@renderer/features/install/stores/useInstallationsStore";
import { platform } from "@renderer/api/platform";
import { BinaryType } from "@renderer/types";
import { GeneralSettingsTab } from "./GeneralSettingsTab";
import { SecuritySettingsTab } from "./NativeSecuritySettings";
import { AboutSettingsTab } from "./NativeAboutSettings";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", async (original) => ({
  ...(await original<typeof import("@renderer/api/native")>()),
  invokeNative: mocks.invoke,
  onNativeEvent: () => () => {},
}));
let savedSettings = settingsFixture({ pinCode: "SET" });
beforeEach(() => {
  savedSettings = settingsFixture({ pinCode: "SET" });
  vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  mocks.invoke
    .mockReset()
    .mockImplementation(
      async (command: string, args: Record<string, unknown>) => {
        if (command === "vault_unlock" || command === "vault_status")
          return bootstrapFixture().storage;
        if (command === "accounts_get") return [accountFixture()];
        if (command === "config_read") return savedSettings;
        if (command === "config_write") {
          savedSettings = { ...savedSettings, ...(args.value as object) };
          return;
        }
        if (command === "system_info" && args.kind === "userAgents")
          return {
            currentUserAgent: "Sentra Native",
            currentIndex: 0,
            autoSwapEnabled:
              savedSettings.userAgentSettings?.autoSwapUserAgent ?? false,
            autoSwapIntervalMinutes:
              savedSettings.userAgentSettings?.autoSwapIntervalMinutes ?? 30,
            agents: ["Sentra Native", "Alternative"],
          };
        if (command === "system_info" && args.kind === "updater")
          return {
            status: "error",
            info: null,
            progress: null,
            error: "Automatic updates are not configured.",
          };
        if (command === "file_pick") return "/fixture/backup.bak";
        if (command === "backup_export") return "/fixture/backup.bak";
        return undefined;
      },
    );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("sends an explicit null when switching to the system installation", () => {
  const path = "/fixture/Player.app";
  const store = useInstallationsStore.getState();
  store.setInstallations([
    {
      id: "fixture-install",
      name: "Custom Player",
      path,
      version: "version-fixture",
      channel: "custom",
      binaryType: BinaryType.MacPlayer,
      lastUpdated: "2026-11-06",
      status: "Ready",
    },
  ]);
  const onUpdateSettings = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  try {
    render(
      <QueryClientProvider client={client}>
        <GeneralSettingsTab
          accounts={[]}
          settings={settingsFixture({ defaultInstallationPath: path })}
          onUpdateSettings={onUpdateSettings}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Custom Player/ }));
    fireEvent.click(screen.getByRole("option", { name: "System Default" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({
      defaultInstallationPath: null,
    });
  } finally {
    cleanup();
    store.setInstallations(store.installations);
    client.clear();
  }
});

it("does not report Discord connected when Rich Presence is only enabled", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "discord_command" && args.action === "state")
      return {
        isEnabled: true,
        isConnected: false,
        currentGame: null,
        currentTab: null,
        statusMode: "full",
        customStatusText: null,
        accountCount: 0,
      };
    return invoke(command, args);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <GeneralSettingsTab
        accounts={[]}
        settings={settingsFixture()}
        onUpdateSettings={vi.fn()}
      />
    </QueryClientProvider>,
  );
  await screen.findByLabelText("Custom Discord details");
  expect(screen.queryByText("Connected", { exact: true })).toBeNull();
  expect(screen.getByText(/Not connected/)).toBeTruthy();
});

function mount(about = false) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {about ? (
        <AboutSettingsTab />
      ) : (
        <SecuritySettingsTab
          accounts={[accountFixture()]}
          settings={savedSettings}
          onUpdateSettings={vi.fn()}
        />
      )}
    </QueryClientProvider>,
  );
}
async function enterPin(prefix: string, pin: string) {
  await screen.findByLabelText(`${prefix} digit 1`);
  for (const [index, digit] of [...pin].entries())
    fireEvent.change(screen.getByLabelText(`${prefix} digit ${index + 1}`), {
      target: { value: digit },
    });
}
async function verifyCurrentPin() {
  fireEvent.click(screen.getByRole("button", { name: "Manage PIN" }));
  await enterPin("Current PIN", "123456");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("button", { name: "Change PIN" });
}
it("awaits the real settings adapter and does not close the advanced dialog on failure", async () => {
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "config_write")
      throw new Error("The configuration changed outside Sentra");
    return original(command, args);
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  mount();
  fireEvent.click(
    screen.getByRole("button", { name: "Configure Roblox advanced settings" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Roblox Advanced Settings",
  });
  fireEvent.click(within(dialog).getByRole("checkbox", { name: "Anti-AFK" }));
  fireEvent.click(within(dialog).getByRole("button", { name: /Save/i }));
  expect(
    await screen.findByText("The configuration changed outside Sentra"),
  ).toBeTruthy();
  expect(
    screen.getByRole("dialog", { name: "Roblox Advanced Settings" }),
  ).toBeTruthy();
});

it("shows an unavailable API User Agent read instead of a static default and can retry", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  let unavailable = true;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (unavailable && command === "system_info" && args.kind === "userAgents")
      throw new Error("API User Agent state is unavailable");
    return invoke(command, args);
  });
  savedSettings = settingsFixture({
    userAgentSettings: {
      currentUserAgentIndex: 0,
      autoSwapUserAgent: true,
      autoSwapIntervalMinutes: 37,
    },
  });
  mount();
  await screen.findByText("Could not load API User Agent settings.");
  expect(screen.queryByText(/Static — Agent/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Configure" })).toBeNull();
  unavailable = false;
  fireEvent.click(
    screen.getByRole("button", { name: "Retry loading API User Agent" }),
  );
  await screen.findByText("Auto-rotating every 37m");
  expect(screen.getByRole("button", { name: "Configure" })).toHaveProperty(
    "disabled",
    false,
  );
  expect(mocks.invoke).not.toHaveBeenCalledWith(
    "config_write",
    expect.anything(),
  );
});

it("keeps the confirmed API rotation summary on rejection and saves the same draft on retry", async () => {
  savedSettings = settingsFixture({
    userAgentSettings: {
      currentUserAgentIndex: 0,
      autoSwapUserAgent: true,
      autoSwapIntervalMinutes: 37,
    },
  });
  const invoke = mocks.invoke.getMockImplementation()!;
  let rejectSave = true;
  mocks.invoke.mockImplementation(async (command, args) => {
    if (rejectSave && command === "config_write")
      throw new Error("API rotation write failed");
    return invoke(command, args);
  });
  mount();
  await screen.findByText("Auto-rotating every 37m");
  fireEvent.click(screen.getByRole("button", { name: "Configure" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "API User Agent Configuration" }),
  );
  const interval = dialog.getByRole<HTMLInputElement>("spinbutton", {
    name: "Rotation interval (minutes)",
  });
  expect(interval.value).toBe("37");
  fireEvent.change(interval, { target: { value: "" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save rotation" }));
  expect(dialog.getByRole("alert").textContent).toMatch(/whole number/);
  expect(mocks.invoke).not.toHaveBeenCalledWith(
    "config_write",
    expect.anything(),
  );
  fireEvent.change(interval, { target: { value: "55" } });
  expect(screen.getByText("Auto-rotating every 37m")).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Save rotation" }));
  await dialog.findByText(
    "Rotation settings not saved: API rotation write failed",
  );
  expect(interval.value).toBe("55");
  expect(screen.getByText("Auto-rotating every 37m")).toBeTruthy();
  rejectSave = false;
  fireEvent.click(dialog.getByRole("button", { name: "Save rotation" }));
  await screen.findByText("Auto-rotating every 55m");
  expect(mocks.invoke).toHaveBeenCalledWith("config_write", {
    key: "settings",
    value: {
      userAgentSettings: {
        currentUserAgentIndex: 0,
        autoSwapUserAgent: true,
        autoSwapIntervalMinutes: 55,
        selectedAt: expect.any(Number),
      },
    },
  });
});
it("opens the security controls and verifies without removing protection", async () => {
  mount();
  expect(screen.getByRole("heading", { name: "Access Control" })).toBeTruthy();
  expect(screen.getByText("Backup Accounts")).toBeTruthy();
  expect(screen.getByText("Restore Accounts")).toBeTruthy();
  await verifyCurrentPin();
  expect(mocks.invoke).toHaveBeenCalledWith("vault_unlock", {
    password: "123456",
  });
  expect(
    mocks.invoke.mock.calls.some(
      ([command]) => command === "vault_set_password",
    ),
  ).toBe(false);
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    mocks.invoke.mock.calls.some(
      ([command]) => command === "vault_set_password",
    ),
  ).toBe(false);
});
it("retains the verified secret only for the explicit PIN change", async () => {
  mount();
  await verifyCurrentPin();
  fireEvent.click(screen.getByRole("button", { name: "Change PIN" }));
  await enterPin("New PIN", "654321");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await enterPin("Confirm PIN", "654321");
  fireEvent.click(screen.getByRole("button", { name: "Save PIN" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("vault_set_password", {
      current: "123456",
      password: "654321",
    }),
  );
});
it("rejects mismatched confirmation without modifying the vault", async () => {
  mount();
  await verifyCurrentPin();
  fireEvent.click(screen.getByRole("button", { name: "Change PIN" }));
  await enterPin("New PIN", "654321");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await enterPin("Confirm PIN", "111111");
  fireEvent.click(screen.getByRole("button", { name: "Save PIN" }));
  await screen.findByText("PINs do not match. Please try again.");
  expect(
    mocks.invoke.mock.calls.some(
      ([command]) => command === "vault_set_password",
    ),
  ).toBe(false);
});
it("supports master-password verification but requires a second removal confirmation", async () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Manage PIN" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Use master password instead" }),
  );
  fireEvent.change(screen.getByLabelText("Current master password"), {
    target: { value: "fixture-master-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove PIN" }));
  expect(
    mocks.invoke.mock.calls.some(
      ([command]) => command === "vault_set_password",
    ),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Remove PIN" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("vault_set_password", {
      current: "fixture-master-password",
      password: null,
    }),
  );
});
it("keeps backup import on the original PIN flow and preserves existing matching accounts", async () => {
  const invoke = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(
    async (command: string, args: Record<string, unknown>) => {
      if (command === "backup_import")
        return [
          accountFixture({ id: "same-user-different-id" }),
          accountFixture({ id: "two", userId: "456", username: "NewFixture" }),
        ];
      return invoke(command, args);
    },
  );
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Load Backup" }));
  await enterPin("PIN", "123456");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: "Select File" }));
  await screen.findByText(
    "Enter the PIN that was used to create the backup file.",
  );
  await enterPin("PIN", "654321");
  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("accounts_save", {
      accounts: [
        accountFixture(),
        expect.objectContaining({ id: "two", userId: "456" }),
      ],
      expectedAccounts: [accountFixture()],
    }),
  );
});
it("reports unconfigured updates and displays the current policy from About", async () => {
  mount(true);
  expect(screen.getByRole("heading", { name: "Application" })).toBeTruthy();
  await screen.findByText("Automatic updates are not configured.");
  expect(screen.queryByText("You are running the latest version")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View Privacy Policy" }));
  const dialog = await screen.findByRole("dialog", { name: "Privacy Policy" });
  expect(
    within(dialog).getByRole("heading", { name: "Local storage" }),
  ).toBeTruthy();
  const content = screen.getByRole("region", {
    name: "Privacy policy content",
  });
  expect(dialog.classList.contains("max-h-[80vh]")).toBe(true);
  expect(content.classList.contains("overflow-y-auto")).toBe(true);
  expect(content.tabIndex).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "Close privacy policy" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
it("never resets configuration when the original clear-data confirmation is cancelled", async () => {
  mount(true);
  fireEvent.click(screen.getByRole("button", { name: "Clear Data & Logout" }));
  expect(window.confirm).toHaveBeenCalledWith(
    expect.stringContaining("recovery copy"),
  );
  expect(
    mocks.invoke.mock.calls.some(([command]) => command === "config_recover"),
  ).toBe(false);
});
it("preserves all existing appearance choices across the native response schema", () => {
  const settings = settingsFixture({
    customTheme: "aurora",
    tint: "forest",
    accentColor: "#ff7700",
    uiDensity: "compact",
    motionSpeed: "none",
    isSidebarCollapsed: true,
    navLayout: "topbar",
    contentRadius: "pill",
    navBorderStyle: "subtle",
    blurIntensity: "heavy",
    iconWeight: "bold",
    fontWeight: "medium",
  });
  expect(settingsSchema.parse(settings)).toEqual(settings);
});
