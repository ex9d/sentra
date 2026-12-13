import {
  Bell,
  ChevronRight,
  Info,
  Palette,
  Settings2,
  Shield,
  Sliders,
} from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../../lib/utils";
import { Button } from "@renderer/components/UI/buttons/Button";
import type { Account, Settings } from "../../types";
import type { SettingsLoadStatus } from "./api/useSettings";
import { AboutSettingsTab } from "./components/AboutSettingsTab";
import { AppearanceSettingsTab } from "./components/AppearanceSettingsTab";
import { GeneralSettingsTab } from "./components/GeneralSettingsTab";
import { NotificationsSettingsTab } from "./components/NotificationsSettingsTab";
import { SecuritySettingsTab } from "./components/SecuritySettingsTab";

const tabs = [
  {
    id: "general",
    label: "General",
    summary: "Accounts and launch",
    description:
      "Choose the account, Roblox installation, and navigation options Sentra uses by default.",
    icon: Sliders,
  },
  {
    id: "appearance",
    label: "Appearance",
    summary: "Theme and layout",
    description:
      "Make Sentra your own with colors, fonts, and layout preferences.",
    icon: Palette,
  },
  {
    id: "notifications",
    label: "Notifications",
    summary: "Friends and sessions",
    description:
      "Choose which friend and session activity you want to hear about.",
    icon: Bell,
  },
  {
    id: "security",
    label: "Security",
    summary: "PIN, backups, and Roblox",
    description:
      "Manage access to Sentra, protect your accounts with backups, and configure Roblox clients.",
    icon: Shield,
  },
  {
    id: "about",
    label: "About",
    summary: "Version and local data",
    description:
      "Find version information, read the privacy policy, and manage local data.",
    icon: Info,
  },
] as const;

type SettingsPage = (typeof tabs)[number]["id"];
const activePageKey = "sentra-settings-active-tab";

interface SettingsTabProps {
  accounts: Account[];
  settings: Settings;
  loadStatus?: SettingsLoadStatus;
  onRetryLoading?: () => void;
  onUpdateSettings: (newSettings: Partial<Settings>) => void;
}

export default function SettingsTab({
  accounts,
  settings,
  loadStatus = "ready",
  onRetryLoading,
  onUpdateSettings,
}: SettingsTabProps) {
  const [activePage, setActivePage] = useState<SettingsPage>(() => {
    try {
      const saved = localStorage.getItem(activePageKey);
      return tabs.find((tab) => tab.id === saved)?.id ?? "general";
    } catch {
      return "general";
    }
  });
  const navigationRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [orientation, setOrientation] = useState<"horizontal" | "vertical">(
    "horizontal",
  );

  useEffect(() => {
    try {
      localStorage.setItem(activePageKey, activePage);
    } catch {}
  }, [activePage]);

  useLayoutEffect(() => {
    const navigation = navigationRef.current;
    if (!navigation) return;
    const updateOrientation = () =>
      setOrientation(
        getComputedStyle(navigation).flexDirection === "column"
          ? "vertical"
          : "horizontal",
      );
    updateOrientation();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateOrientation);
    observer.observe(navigation);
    return () => observer.disconnect();
  }, [loadStatus]);

  function selectPage(page: SettingsPage) {
    if (page === activePage) return;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setActivePage(page);
  }

  function handleTabKey(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let next: number;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        next = (index + 1) % tabs.length;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        next = (index + tabs.length - 1) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const page = tabs[next].id;
    selectPage(page);
    navigationRef.current
      ?.querySelector<HTMLButtonElement>(`#settings-tab-${page}`)
      ?.focus();
  }

  const pages = {
    general: (
      <GeneralSettingsTab
        accounts={accounts}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />
    ),
    appearance: <AppearanceSettingsTab />,
    notifications: <NotificationsSettingsTab />,
    security: (
      <SecuritySettingsTab
        accounts={accounts}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />
    ),
    about: <AboutSettingsTab />,
  };

  return (
    <div className="@container/settings-shell flex h-full min-w-0 flex-col overflow-hidden bg-[var(--color-surface)] text-[var(--color-text-secondary)]">
      <header className="flex h-[68px] shrink-0 items-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-surface-strong)] px-5 @3xl/settings-shell:px-7">
        <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)]">
          <Settings2 size={18} aria-hidden="true" />
        </span>
        <h1 className="text-lg font-semibold tracking-tight text-[var(--color-text-primary)]">
          App Settings
        </h1>
      </header>

      {loadStatus !== "ready" ? (
        <div className="space-y-3 px-5 py-6 @3xl/settings-shell:px-7">
          {loadStatus === "loading" ? (
            <p role="status" className="text-sm">
              Loading app settings…
            </p>
          ) : (
            <>
              <p role="alert" className="text-sm text-red-400">
                Could not load app settings.
              </p>
              <p className="text-xs">
                Settings are unavailable until Sentra can read the saved values.
              </p>
              <Button type="button" size="sm" onClick={onRetryLoading}>
                Retry loading settings
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col @3xl/settings-shell:flex-row">
          <aside className="min-w-0 shrink-0 border-b border-[var(--color-border)] bg-[var(--color-surface-strong)]/50 @3xl/settings-shell:w-56 @3xl/settings-shell:overflow-y-auto @3xl/settings-shell:border-r @3xl/settings-shell:border-b-0">
            <div className="hidden px-6 pt-6 pb-2 text-xs font-medium text-[var(--color-text-muted)] @3xl/settings-shell:block">
              Categories
            </div>
            <div
              ref={navigationRef}
              role="tablist"
              aria-label="App settings"
              aria-orientation={orientation}
              className="flex gap-1 overflow-x-auto px-3 py-2.5 @3xl/settings-shell:flex-col @3xl/settings-shell:overflow-visible @3xl/settings-shell:px-3 @3xl/settings-shell:pt-1"
            >
              {tabs.map(({ id, label, summary, icon: Icon }, index) => {
                const isActive = activePage === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={`settings-tab-${id}`}
                    aria-label={label}
                    aria-selected={isActive}
                    aria-controls={`settings-panel-${id}`}
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => selectPage(id)}
                    onKeyDown={(event) => handleTabKey(event, index)}
                    className={cn(
                      "flex shrink-0 items-center gap-2.5 rounded-[var(--radius-lg)] border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-color)] @3xl/settings-shell:min-h-14",
                      isActive
                        ? "border-[var(--accent-color-border)] bg-[var(--accent-color-soft)] text-[var(--color-text-primary)]"
                        : "border-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]",
                    )}
                  >
                    <Icon
                      size={17}
                      className={cn(
                        "shrink-0",
                        isActive && "text-[var(--accent-color-text)]",
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block whitespace-nowrap text-sm font-medium">
                        {label}
                      </span>
                      <span className="hidden truncate text-xs leading-relaxed text-[var(--color-text-secondary)] @3xl/settings-shell:block">
                        {summary}
                      </span>
                    </span>
                    <ChevronRight
                      size={14}
                      aria-hidden="true"
                      className={cn(
                        "hidden shrink-0 text-[var(--color-text-muted)] @3xl/settings-shell:block",
                        !isActive && "invisible",
                      )}
                    />
                  </button>
                );
              })}
            </div>
          </aside>

          <div
            ref={scrollRef}
            className="@container/settings min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-thin"
          >
            {tabs.map(({ id, label, description, icon: Icon }) => (
              <section
                key={id}
                role="tabpanel"
                id={`settings-panel-${id}`}
                aria-labelledby={`settings-tab-${id}`}
                hidden={activePage !== id}
                tabIndex={0}
                className="mx-auto max-w-5xl p-5 pb-10 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-color)] @xl/settings:p-8 @xl/settings:pb-12"
              >
                {activePage === id && (
                  <>
                    <div className="mb-6 flex items-start gap-4 border-b border-[var(--color-border)] pb-5 @xl/settings:mb-7">
                      <span className="grid size-11 shrink-0 place-items-center rounded-[var(--radius-xl)] border border-[var(--accent-color-border)] bg-[var(--accent-color-faint)] text-[var(--accent-color-text)]">
                        <Icon size={21} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <h2 className="text-2xl font-semibold tracking-tight text-[var(--color-text-primary)]">
                          {label}
                        </h2>
                        <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                          {description}
                        </p>
                      </div>
                    </div>
                    {pages[id]}
                  </>
                )}
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
