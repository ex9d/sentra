import { expect, it } from "vitest";
import {
  DEFAULT_SIDEBAR_TAB_ORDER,
  getVisibleSidebarTabs,
  sanitizeSidebarOrder,
  sidebarSection,
  SIDEBAR_SECTIONS,
} from "./navigation";
import type { TabId } from "../renderer/src/types";

it("repairs scattered legacy orders while preserving custom order inside each group", () => {
  const result = sanitizeSidebarOrder([
    "Settings",
    "Watcher",
    "Avatar",
    "Catalog",
    "Accounts",
    "Generator",
    "Watcher",
    "unknown",
  ] as TabId[]);
  expect(result).toHaveLength(DEFAULT_SIDEBAR_TAB_ORDER.length);
  expect(new Set(result).size).toBe(result.length);
  expect(result.indexOf("Avatar")).toBeLessThan(result.indexOf("Accounts"));
  expect(result.indexOf("Watcher")).toBeLessThan(result.indexOf("Generator"));
  expect(result).toEqual(
    SIDEBAR_SECTIONS.flatMap((section) =>
      result.filter((tab) => sidebarSection(tab) === section),
    ),
  );
  expect(result.slice(-2)).toEqual(["Settings", "AccountSettings"]);
});
it("keeps App Settings visible even when complete neighboring groups are hidden", () => {
  const hidden = DEFAULT_SIDEBAR_TAB_ORDER.filter(
    (tab) => sidebarSection(tab) === "explore" || tab === "Settings",
  );
  expect(getVisibleSidebarTabs(undefined, hidden)).toContain("Settings");
  expect(
    getVisibleSidebarTabs(undefined, hidden).some(
      (tab) => sidebarSection(tab) === "explore",
    ),
  ).toBe(false);
});
