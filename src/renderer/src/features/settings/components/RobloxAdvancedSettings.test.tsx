import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { settingsFixture } from "@renderer/tests/fixtures";
import { api } from "@renderer/api";
import { platform } from "@renderer/api/platform";
import RobloxAdvancedSettings from "./RobloxAdvancedSettings";
afterEach(cleanup);
it("saves the selected anti-AFK interval", async () => {
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  const save = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture()}
      onSettingsChange={save}
      onClose={close}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Anti-AFK" }));
  const interval = screen.getByRole("spinbutton", {
    name: "Anti-AFK interval in minutes",
  });
  fireEvent.change(interval, { target: { value: "7" } });
  fireEvent.click(screen.getByRole("button", { name: /Save/i }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      antiAfkEnabled: true,
      antiAfkIntervalMinutes: 7,
    }),
  );
  expect(close).toHaveBeenCalledOnce();
});
it("keeps a failed save as a draft and does not arrange until persistence succeeds", async () => {
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  const close = vi.fn();
  let finish!: () => void;
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Save failed"))
    .mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
  const arrange = vi
    .spyOn(api, "tileGameWindows")
    .mockResolvedValue({ success: true, message: "Arranged" });
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture({ windowLayoutEnabled: true })}
      onSettingsChange={save}
      onClose={close}
    />,
  );
  const width = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Width",
  });
  fireEvent.change(width, { target: { value: "800" } });
  const saveButton = screen.getByRole("button", { name: "Save Settings" });
  fireEvent.click(saveButton);
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Save failed",
  );
  expect(width.value).toBe("800");
  expect(arrange).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(saveButton);
  expect(save.mock.calls).toEqual([
    [{ windowLayoutWidth: 800 }],
    [{ windowLayoutWidth: 800 }],
  ]);
  expect(arrange).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(arrange).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
it("preserves unsupported legacy preferences without presenting them as working controls", async () => {
  vi.spyOn(platform, "isWindows", "get").mockReturnValue(true);
  const save = vi.fn().mockResolvedValue(undefined);
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture({
        enableOptimizations: true,
        optimizeRamEnabled: true,
        cpuOptimization: 20,
        headlessModeEnabled: true,
        timeoutRelaunchEnabled: true,
        framerateCapEnabled: true,
        framerateCapValue: 1000,
      })}
      onSettingsChange={save}
      onClose={vi.fn()}
    />,
  );
  for (const name of ["DirectX 12", "Headless Mode"]) {
    const control = screen.getByRole("checkbox", { name });
    expect(control.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(control);
  }
  expect(
    screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Frames per second",
    }).value,
  ).toBe("1000");
  fireEvent.click(screen.getByRole("checkbox", { name: "Anti-AFK" }));
  fireEvent.click(screen.getByRole("button", { name: /Save/i }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({ antiAfkEnabled: true }),
  );
});
it("rejects invalid integers on Save without truncating or clamping drafts", async () => {
  vi.spyOn(platform, "isWindows", "get").mockReturnValue(true);
  const save = vi.fn().mockResolvedValue(undefined);
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture()}
      onSettingsChange={save}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "FPS Cap" }));
  const fps = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Frames per second",
  });
  fireEvent.change(fps, { target: { value: "1" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Anti-AFK" }));
  const interval = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Anti-AFK interval in minutes",
  });
  fireEvent.change(interval, { target: { value: "2.9" } });
  const saveButton = screen.getByRole("button", { name: "Save Settings" });
  fireEvent.click(saveButton);
  expect(screen.getByRole("alert").textContent).toMatch(
    /Anti-AFK.*whole number from 1 to 19/,
  );
  expect(interval.value).toBe("2.9");
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(interval, { target: { value: "2" } });
  fireEvent.click(saveButton);
  expect(screen.getByRole("alert").textContent).toMatch(
    /Frames per second.*15 to 360/,
  );
  expect(fps.value).toBe("1");
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(fps, { target: { value: "361" } });
  fireEvent.click(saveButton);
  expect(screen.getByRole("alert").textContent).toMatch(
    /Frames per second.*15 to 360/,
  );
  expect(fps.value).toBe("361");
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(fps, { target: { value: "360" } });
  fireEvent.click(saveButton);
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      antiAfkEnabled: true,
      antiAfkIntervalMinutes: 2,
      framerateCapEnabled: true,
      framerateCapValue: 360,
    }),
  );
});
it("does not offer Windows-only saved graphics and FPS controls on macOS", () => {
  vi.spyOn(platform, "isWindows", "get").mockReturnValue(false);
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture()}
      onSettingsChange={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  for (const name of [
    "FPS Cap",
    "Low-End Mode",
    "System optimizations",
    "RAM cleanup",
    "CPU limiter",
    "Name client windows",
  ]) {
    expect(
      screen.getByRole("checkbox", { name }).getAttribute("aria-disabled"),
    ).toBe("true");
  }
});

it("keeps invalid custom sizes unsaved and clears a saved dimension to Auto", async () => {
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  const save = vi.fn().mockResolvedValue(undefined);
  const arrange = vi
    .spyOn(api, "tileGameWindows")
    .mockResolvedValue({ success: true, message: "Arranged" });
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture({
        windowLayoutEnabled: true,
        windowLayoutWidth: 640,
        windowLayoutHeight: 480,
      })}
      onSettingsChange={save}
      onClose={vi.fn()}
    />,
  );
  const width = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Width",
  });
  const saveButton = screen.getByRole("button", { name: "Save Settings" });
  fireEvent.change(width, { target: { value: "199" } });
  fireEvent.click(saveButton);
  expect(screen.getByRole("alert").textContent).toMatch(
    /200 to 3840, or leave blank for Auto/,
  );
  expect(width.getAttribute("aria-invalid")).toBe("true");
  expect(save).not.toHaveBeenCalled();
  expect(arrange).not.toHaveBeenCalled();
  fireEvent.change(width, { target: { value: "" } });
  fireEvent.click(saveButton);
  await waitFor(() =>
    expect(arrange).toHaveBeenCalledWith({
      pattern: "grid",
      spacing: 12,
      columns: 3,
      width: 0,
      height: 480,
    }),
  );
  expect(save).toHaveBeenCalledExactlyOnceWith({ windowLayoutWidth: 0 });
});
it("retries the confirmed layout after arrangement fails even before the parent refreshes", async () => {
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const arrange = vi
    .spyOn(api, "tileGameWindows")
    .mockRejectedValueOnce(new Error("Accessibility permission required"))
    .mockResolvedValueOnce({ success: true, message: "Arranged" });
  const save = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture()}
      onSettingsChange={save}
      onClose={close}
    />,
  );
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Arrange client windows" }),
  );
  expect((screen.getByRole("combobox") as HTMLSelectElement).disabled).toBe(
    false,
  );
  expect(
    (screen.getByRole("spinbutton", { name: "Width" }) as HTMLInputElement)
      .disabled,
  ).toBe(false);
  expect(
    (screen.getByRole("spinbutton", { name: "Height" }) as HTMLInputElement)
      .disabled,
  ).toBe(false);
  const width = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Width",
  });
  fireEvent.change(width, { target: { value: "800" } });
  fireEvent.click(screen.getByRole("button", { name: /Save/i }));
  expect(
    await screen.findByText(
      "Settings saved, but windows could not be arranged: Accessibility permission required",
    ),
  ).toBeTruthy();
  expect(save).toHaveBeenCalledExactlyOnceWith({
    windowLayoutEnabled: true,
    windowLayoutWidth: 800,
  });
  const layout = {
    pattern: "grid",
    spacing: 12,
    columns: 3,
    width: 800,
    height: 0,
  };
  expect(arrange).toHaveBeenCalledExactlyOnceWith(layout);
  expect(width.value).toBe("800");
  fireEvent.click(screen.getByRole("button", { name: "Arrange now" }));
  await screen.findByText("Arranged");
  expect(arrange.mock.calls).toEqual([[layout], [layout]]);
  expect(save).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});

it("applies independent Windows controls without bundling unwanted caps", async () => {
  vi.spyOn(platform, "isWindows", "get").mockReturnValue(true);
  const save = vi.fn().mockResolvedValue(undefined);
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture()}
      onSettingsChange={save}
      onClose={vi.fn()}
    />,
  );
  for (const name of [
    "System optimizations",
    "RAM cleanup",
    "CPU limiter",
    "Name client windows",
    "Timeout relaunch",
  ]) {
    const control = screen.getByRole("checkbox", { name });
    expect(control.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(control);
  }
  expect(
    screen.getByRole("spinbutton", { name: "RAM cleanup threshold in MB" }),
  ).toHaveProperty("value", "2048");
  fireEvent.change(
    screen.getByRole("spinbutton", { name: "CPU limit percent" }),
    { target: { value: "35" } },
  );
  fireEvent.click(screen.getByRole("button", { name: /Save/i }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      enableOptimizations: true,
      optimizeRamEnabled: true,
      cpuOptimization: 35,
      renameWindowsEnabled: true,
      timeoutRelaunchEnabled: true,
    }),
  );
});

it("transmits bounded custom dimensions to native tiling", async () => {
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  const arrange = vi
    .spyOn(api, "tileGameWindows")
    .mockResolvedValue({ success: true, message: "Arranged" });
  const save = vi.fn().mockResolvedValue(undefined);
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture()}
      onSettingsChange={save}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Arrange client windows" }),
  );
  fireEvent.change(screen.getByRole("spinbutton", { name: "Width" }), {
    target: { value: "640" },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Height" }), {
    target: { value: "480" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save/i }));
  await waitFor(() =>
    expect(arrange).toHaveBeenCalledWith({
      pattern: "grid",
      spacing: 12,
      columns: 3,
      width: 640,
      height: 480,
    }),
  );
  expect(save).toHaveBeenCalledWith({
    windowLayoutEnabled: true,
    windowLayoutWidth: 640,
    windowLayoutHeight: 480,
  });
});

it("lets users clear a dimension and type it without changing intermediate digits", async () => {
  vi.spyOn(platform, "isMac", "get").mockReturnValue(true);
  const user = userEvent.setup();
  const save = vi.fn().mockResolvedValue(undefined);
  const arrange = vi
    .spyOn(api, "tileGameWindows")
    .mockResolvedValue({ success: true, message: "Arranged" });
  render(
    <RobloxAdvancedSettings
      settings={settingsFixture({ windowLayoutEnabled: true })}
      onSettingsChange={save}
      onClose={vi.fn()}
    />,
  );
  const width = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Width",
  });
  await user.click(width);
  await user.keyboard("8");
  expect(width.value).toBe("8");
  await user.keyboard("00");
  expect(width.value).toBe("800");
  expect(save).not.toHaveBeenCalled();
  expect(arrange).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Arrange now" })).toHaveProperty(
    "disabled",
    true,
  );
  await user.click(screen.getByRole("button", { name: /Save/i }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({ windowLayoutWidth: 800 }),
  );
  expect(arrange).toHaveBeenCalledWith(expect.objectContaining({ width: 800 }));
  expect(save.mock.invocationCallOrder[0]).toBeLessThan(
    arrange.mock.invocationCallOrder[0],
  );
});
