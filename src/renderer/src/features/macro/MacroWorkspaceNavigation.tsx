import { moveNavigationFocus } from "@renderer/components/UI/navigation/navigationKeys";
import {
  Activity,
  Keyboard,
  Layers,
  ScanEye,
  Settings2,
  Shovel,
  Sprout,
  Ticket,
  Wrench,
} from "lucide-react";

export const pageGuidance = {
  bss: [
    "Gather workspace",
    "Choose a field card, then set its gather limits and pattern. Open Pattern library to choose a script or Route preview to check the planned path.",
  ],
  collect: [
    "Collection routines",
    "Intervals schedule attempts, not rewards. Use Edit → Preview approach to see a built-in route.",
  ],
  planters: [
    "Planter visits",
    "Set daily visit times or a repeating interval in each lane. Blocks end at a scheduled visit time, not when the planter finishes growing.",
  ],
  dashboard: [
    "Macro status",
    "See which client is running, where it is in the trip, and what needs attention. Open the activity log for details.",
  ],
  logs: [
    "Macro activity",
    "Filter by message, severity, or account. Filters apply immediately and don’t change the macro.",
  ],
  universal: [
    "Recorder workspace",
    "Record or edit a sequence, then use Save macro before playback. Recorded detours need an account-owned trip that starts and ends at the hive.",
  ],
  vision: [
    "Capture workspace",
    "Capture the selected client on demand and save a crop as an image template. Adjust the automatic detection rate in Macro settings.",
  ],
  experimental: [
    "Compatibility checks",
    "Check whether this host supports input, recording, and capture. A supported host doesn’t guarantee that Roblox accepted input.",
  ],
} as const;

export type MacroPage = keyof typeof pageGuidance | "settings";

const pages = [
  ["bss", "Gather", Shovel],
  ["collect", "Collect", Ticket],
  ["planters", "Planters", Sprout],
  ["dashboard", "Status", Activity],
  ["universal", "Tools", Wrench],
  ["settings", "Settings", Settings2],
] as const;

const toolPages = [
  ["universal", "Recorder", Keyboard],
  ["vision", "Capture & detection", ScanEye],
  ["experimental", "Compatibility", Layers],
] as const;

export const isMacroToolsPage = (page: MacroPage) =>
  toolPages.some(([id]) => id === page);

export const macroNavFocus =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]";

export default function MacroWorkspaceNavigation({
  page,
  onChange,
}: {
  page: MacroPage;
  onChange: (page: MacroPage) => void;
}) {
  const primary = isMacroToolsPage(page)
    ? "universal"
    : page === "logs"
      ? "dashboard"
      : page;
  return (
    <>
      <nav
        className="flex flex-wrap gap-1 px-3 pb-2"
        aria-label="Macro sections"
        onKeyDown={moveNavigationFocus}
      >
        {pages.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-current={primary === id ? "page" : undefined}
            className={`inline-flex min-h-9 items-center gap-2 rounded-[var(--control-radius)] border px-2.5 text-sm font-medium ${macroNavFocus} ${primary === id ? "border-[var(--accent-color)]/45 bg-[var(--accent-color)]/10 text-[var(--color-text-primary)]" : "border-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"}`}
          >
            <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      {primary === "universal" && (
        <nav
          aria-label="Macro tools"
          className="flex flex-wrap gap-1 border-t border-[var(--color-border)] px-3 py-1.5"
          onKeyDown={moveNavigationFocus}
        >
          {toolPages.map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => onChange(id)}
              aria-current={page === id ? "page" : undefined}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-[var(--control-radius)] px-2.5 text-xs font-medium ${macroNavFocus} ${page === id ? "bg-[var(--color-surface-hover)] text-[var(--color-text-primary)]" : "text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]"}`}
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
      )}
    </>
  );
}
