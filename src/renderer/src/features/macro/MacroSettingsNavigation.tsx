import { moveNavigationFocus } from "@renderer/components/UI/navigation/navigationKeys";
import {
  Activity,
  Bot,
  Camera,
  Compass,
  Download,
  Keyboard,
  ListOrdered,
  MessageSquare,
  Route,
  Save,
  Settings2,
  Users,
} from "lucide-react";
import { macroNavFocus } from "./MacroWorkspaceNavigation";

export type SettingsSection =
  | "macroHotkeys"
  | "macroCapture"
  | "macroMisc"
  | "macroDiagnostics"
  | "macroReports"
  | "game"
  | "navigation"
  | "backpack"
  | "launch"
  | "priority"
  | "detourPreview"
  | "presets"
  | "profiles";

const groups = [
  { id: "macro", label: "Macro", icon: Settings2, first: "macroMisc" },
  { id: "game", label: "Game", icon: Bot, first: "game" },
  { id: "priority", label: "Priority", icon: ListOrdered, first: "priority" },
  { id: "presets", label: "Presets", icon: Save, first: "presets" },
] as const;

export function settingsGroup(section: SettingsSection) {
  if (["game", "navigation", "backpack", "launch"].includes(section))
    return "game";
  if (section === "priority" || section === "detourPreview") return "priority";
  if (section === "presets" || section === "profiles") return "presets";
  return "macro";
}

const sections = {
  macro: [
    ["macroHotkeys", "Hotkeys", Keyboard],
    ["macroCapture", "Capture", Camera],
    ["macroMisc", "Misc", Settings2],
    ["macroDiagnostics", "Diagnostics", Activity],
    ["macroReports", "Reports", MessageSquare],
  ],
  game: [
    ["game", "Movement", Bot],
    ["navigation", "Routing", Route],
    ["launch", "Join", Users],
  ],
  priority: [
    ["priority", "Task order", ListOrdered],
    ["detourPreview", "Detour preview", Compass],
  ],
  presets: [
    ["presets", "Saved presets", Save],
    ["profiles", "Import & export", Download],
  ],
} as const;

export const settingsGuidance: Record<SettingsSection, [string, string]> = {
  macroHotkeys: [
    "Stop from the keyboard",
    "Emergency stop interrupts pending starts, playback, and recording. Use the shortcut below when Roblox has focus.",
  ],
  macroCapture: [
    "Detection preferences",
    "Detection rate applies across accounts and shares a Save with Misc. Image templates are managed separately below.",
  ],
  macroMisc: [
    "Global Macro preferences",
    "Save startup timing here or from Capture. Activity filters apply immediately. These options aren’t part of the selected account’s profile.",
  ],
  macroDiagnostics: [
    "Macro diagnostics",
    "Review the native engine and missing permissions before trying a run. Use Capture to inspect image templates.",
  ],
  macroReports: [
    "Delivery settings",
    "Configure webhook reports separately from the Gather profile. Send test is optional and does not save the form.",
  ],
  game: [
    "Account movement calibration",
    "Use your unbuffed speed in Bee Swarm Simulator. Save game settings applies calibration to this account, not to every account.",
  ],
  navigation: [
    "Hive and field travel",
    "Save game settings to choose Automatic or recorded travel. Recorded routes and return options below belong to the Gather profile.",
  ],
  backpack: [
    "Hive and field travel",
    "Backpack and return options belong to the selected Gather card. Use the profile Save to apply those changes.",
  ],
  launch: [
    "Joining from Macro",
    "Set a destination for the next launch without changing saved Game settings. This shortcut does not launch Roblox.",
  ],
  priority: [
    "Choose a task order",
    "Set which kind goes first when both are due. Use the profile Save to apply the order, or compare policies without saving.",
  ],
  detourPreview: [
    "Compare scheduled visits",
    "Inspect the current profile draft using saved travel settings. This preview doesn’t include live retries or checks and never runs a visit.",
  ],
  presets: [
    "Reuse a profile",
    "Load a preset into the current account’s draft, then review and save it when ready.",
  ],
  profiles: [
    "Transfer a profile",
    "Export a copy or review an import for the selected account. Confirm the account and review what will be replaced before importing.",
  ],
};

export default function MacroSettingsNavigation({
  section,
  onChange,
}: {
  section: SettingsSection;
  onChange: (section: SettingsSection) => void;
}) {
  const group = settingsGroup(section);
  return (
    <>
      <nav
        aria-label="Macro settings categories"
        className="col-span-full flex flex-wrap gap-1 border-b border-[var(--color-border)] pb-1"
        onKeyDown={moveNavigationFocus}
      >
        {groups.map(({ id, label, icon: Icon, first }) => (
          <button
            key={id}
            type="button"
            aria-current={group === id ? "page" : undefined}
            onClick={() => onChange(first)}
            className={`flex min-h-9 items-center gap-2 rounded-t-[var(--control-radius)] border-b-2 px-3 text-sm ${macroNavFocus} ${group === id ? "border-[var(--accent-color)] bg-[var(--color-surface-hover)] font-medium text-[var(--color-text-primary)]" : "border-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)]"}`}
          >
            <Icon size={14} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <nav
        aria-label="Macro settings"
        className="flex flex-wrap gap-1 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5 @min-[720px]:flex-col @min-[720px]:self-start"
        onKeyDown={moveNavigationFocus}
      >
        {sections[group].map(([id, label, Icon]) => {
          const active =
            section === id || (section === "backpack" && id === "navigation");
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onChange(id)}
              className={`flex min-h-8 items-center gap-2 rounded-[var(--control-radius)] border-l-2 px-2.5 py-1.5 text-left text-xs ${macroNavFocus} ${active ? "border-[var(--accent-color)] bg-[var(--color-surface-hover)] font-medium text-[var(--color-text-primary)]" : "border-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]"}`}
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </nav>
    </>
  );
}
