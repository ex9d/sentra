import type { TabId } from "../renderer/src/types";
export const SIDEBAR_TAB_IDS = [
  "Accounts",
  "Profile",
  "Friends",
  "Groups",
  "Avatar",
  "Games",
  "Catalog",
  "Inventory",
  "Transactions",
  "Install",
  "Watcher",
  "Sniper",
  "Generator",
  "Macro",
  "Logs",
  "Settings",
  "AccountSettings",
] as const satisfies readonly TabId[];
export const DEFAULT_SIDEBAR_TAB_ORDER: TabId[] = [
  "Accounts",
  "Profile",
  "Friends",
  "Groups",
  "Avatar",
  "Games",
  "Catalog",
  "Inventory",
  "Transactions",
  "Install",
  "Watcher",
  "Sniper",
  "Generator",
  "Macro",
  "Logs",
  "Settings",
  "AccountSettings",
];
export const LOCKED_SIDEBAR_TABS: TabId[] = ["Settings"];
export const SIDEBAR_SECTIONS = [
  "profile",
  "explore",
  "system",
  "settings",
] as const;
export type SidebarSection = (typeof SIDEBAR_SECTIONS)[number];
export const sidebarSection = (tab: TabId): SidebarSection => {
  const index = DEFAULT_SIDEBAR_TAB_ORDER.indexOf(tab);
  if (index < 5) return "profile";
  if (index < 9) return "explore";
  if (index < 15) return "system";
  return "settings";
};
export const sanitizeSidebarOrder = (order?: TabId[]): TabId[] => {
  const provided = Array.isArray(order) ? order : [];
  const seen = new Set<TabId>();
  const valid: TabId[] = [];
  for (const tab of provided) {
    if (SIDEBAR_TAB_IDS.includes(tab as TabId) && !seen.has(tab as TabId)) {
      const casted = tab as TabId;
      valid.push(casted);
      seen.add(casted);
    }
  }
  for (const tab of DEFAULT_SIDEBAR_TAB_ORDER) {
    if (!seen.has(tab)) {
      valid.push(tab);
      seen.add(tab);
    }
  }
  // Preserve custom order within groups and repair scattered legacy orders.
  return SIDEBAR_SECTIONS.flatMap((section) =>
    valid.filter((tab) => sidebarSection(tab) === section),
  );
};
export const sanitizeSidebarHidden = (hidden?: TabId[]): TabId[] => {
  if (!Array.isArray(hidden)) return [];
  const seen = new Set<TabId>();
  const sanitized: TabId[] = [];
  for (const tab of hidden) {
    if (
      SIDEBAR_TAB_IDS.includes(tab as TabId) &&
      !LOCKED_SIDEBAR_TABS.includes(tab as TabId) &&
      !seen.has(tab as TabId)
    ) {
      const casted = tab as TabId;
      sanitized.push(casted);
      seen.add(casted);
    }
  }
  return sanitized;
};
export const getVisibleSidebarTabs = (
  order?: TabId[],
  hidden?: TabId[],
): TabId[] => {
  const normalizedHidden = sanitizeSidebarHidden(hidden);
  return sanitizeSidebarOrder(order).filter(
    (tab) => !normalizedHidden.includes(tab),
  );
};
