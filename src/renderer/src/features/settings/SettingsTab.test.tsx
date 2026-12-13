import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { settingsFixture } from "@renderer/tests/fixtures";
import SettingsTab from "./SettingsTab";
vi.mock("./components/GeneralSettingsTab", () => ({
  GeneralSettingsTab: () => <div>General preferences</div>,
}));
vi.mock("./components/AppearanceSettingsTab", () => ({
  AppearanceSettingsTab: () => <div>Appearance preferences</div>,
}));
vi.mock("./components/NotificationsSettingsTab", () => ({
  NotificationsSettingsTab: () => <div>Notification preferences</div>,
}));
vi.mock("./components/SecuritySettingsTab", () => ({
  SecuritySettingsTab: () => <div>Security preferences</div>,
}));
vi.mock("./components/AboutSettingsTab", () => ({
  AboutSettingsTab: () => <div>About Sentra</div>,
}));
beforeEach(() => localStorage.clear());
afterEach(cleanup);
it("uses compact keyboard-accessible tabs and remembers the selected page", () => {
  render(
    <SettingsTab
      accounts={[]}
      settings={settingsFixture()}
      onUpdateSettings={vi.fn()}
    />,
  );
  const general = screen.getByRole("tab", { name: "General" });
  general.focus();
  fireEvent.keyDown(general, { key: "ArrowRight" });
  expect(document.activeElement).toBe(
    screen.getByRole("tab", { name: "Appearance" }),
  );
  expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
    "settings-tab-appearance",
  );
  expect(localStorage.getItem("sentra-settings-active-tab")).toBe("appearance");
  fireEvent.keyDown(document.activeElement!, { key: "End" });
  expect(
    screen.getByRole("tab", { name: "About" }).getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.keyDown(document.activeElement!, { key: "Home" });
  expect(general.getAttribute("aria-selected")).toBe("true");
});
it("ignores invalid saved pages", () => {
  localStorage.setItem("sentra-settings-active-tab", "invalid");
  render(
    <SettingsTab
      accounts={[]}
      settings={settingsFixture()}
      onUpdateSettings={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("tab", { name: "General" }).getAttribute("aria-selected"),
  ).toBe("true");
});
