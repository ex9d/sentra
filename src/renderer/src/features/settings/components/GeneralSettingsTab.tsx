import { api } from "@renderer/api";
import { resolvePrimaryAccount } from "@renderer/utils/primaryAccount";
import {
  DEFAULT_SIDEBAR_TAB_ORDER,
  LOCKED_SIDEBAR_TABS,
  sanitizeSidebarHidden,
  sanitizeSidebarOrder,
  sidebarSection,
} from "@shared/navigation";
import { useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  HardDrive,
  PanelLeft,
  RotateCcw,
  Users,
} from "lucide-react";
import React, { useMemo } from "react";
import { Button } from "../../../components/UI/buttons/Button";
import CustomCheckbox from "../../../components/UI/buttons/CustomCheckbox";
import CustomDropdown, {
  DropdownOption,
} from "../../../components/UI/menus/CustomDropdown";
import {
  SIDEBAR_TAB_DEFINITION_MAP,
  SidebarTabDefinition,
} from "../../../constants/sidebarTabs";
import { Account, Settings, TabId } from "../../../types";
import { useInstallations } from "../../install/stores/useInstallationsStore";
import { useDiscordPresence } from "../api/useDiscordPresence";
import { BentoCard, BentoToggle, SectionHeading } from "./SharedComponents";
interface GeneralSettingsTabProps {
  accounts: Account[];
  settings: Settings;
  onUpdateSettings: (newSettings: Partial<Settings>) => void;
}
export const GeneralSettingsTab: React.FC<GeneralSettingsTabProps> = ({
  accounts,
  settings,
  onUpdateSettings,
}) => {
  const installations = useInstallations();
  const sidebarTabOrder = useMemo(
    () => sanitizeSidebarOrder(settings.sidebarTabOrder),
    [settings.sidebarTabOrder],
  );
  const sidebarHiddenTabs = useMemo(
    () => sanitizeSidebarHidden(settings.sidebarHiddenTabs),
    [settings.sidebarHiddenTabs],
  );
  const sidebarTabs = useMemo(
    () =>
      sidebarTabOrder
        .map((tabId) => SIDEBAR_TAB_DEFINITION_MAP[tabId])
        .filter(Boolean) as SidebarTabDefinition[],
    [sidebarTabOrder],
  );
  const hiddenSidebarTabsSet = useMemo(
    () => new Set(sidebarHiddenTabs),
    [sidebarHiddenTabs],
  );
  const configuredPrimaryId = accounts.some(
    (account) => account.id === settings.primaryAccountId,
  )
    ? settings.primaryAccountId
    : null;
  const automaticAccount = resolvePrimaryAccount(accounts);
  const accountOptions: DropdownOption[] = [
    {
      value: "",
      label: "Automatic",
      subLabel: "First signed-in account when available",
    },
    ...accounts.map((account) => ({
      value: account.id,
      label: account.displayName,
      labelNode: settings.privacyMode ? (
        <span style={{ filter: "blur(16px)" }}>{account.displayName}</span>
      ) : undefined,
      subLabel: `@${account.username}`,
      subLabelNode: settings.privacyMode ? (
        <span style={{ filter: "blur(16px)" }}>@{account.username}</span>
      ) : undefined,
    })),
  ];
  const installationOptions: DropdownOption[] = [
    { value: "", label: "System Default" },
    ...installations.map((inst) => ({
      value: inst.path,
      label: inst.name,
      subLabel: inst.version.substring(0, 15) + "...",
    })),
  ];
  const { presence, togglePresence, enabled, status, refreshPresence } =
    useDiscordPresence();
  const discordRPCState = presence.data;
  const updateDiscordMode = useMutation({
    mutationFn: async (mode: "full" | "playing" | "accounts" | "minimal") => {
      await api.setDiscordRPCStatusMode(mode);
    },
    onSuccess: refreshPresence,
  });
  const updateDiscordText = useMutation({
    mutationFn: async (text: string | null) => {
      await api.setDiscordRPCCustomText(text);
    },
    onSuccess: refreshPresence,
  });
  const handlePrimaryAccountChange = (value: string) => {
    onUpdateSettings({ primaryAccountId: value === "" ? null : value });
  };
  const handleDefaultInstallChange = (value: string) => {
    onUpdateSettings({
      defaultInstallationPath: value || null,
    });
  };
  const handleToggleTabVisibility = (tabId: TabId) => {
    if (LOCKED_SIDEBAR_TABS.includes(tabId)) return;
    const nextHidden = hiddenSidebarTabsSet.has(tabId)
      ? sidebarHiddenTabs.filter((id) => id !== tabId)
      : [...sidebarHiddenTabs, tabId];
    onUpdateSettings({ sidebarHiddenTabs: nextHidden });
  };
  const handleMoveTab = (tabId: TabId, direction: number) => {
    const currentIndex = sidebarTabOrder.indexOf(tabId);
    if (currentIndex === -1) return;
    const targetIndex = currentIndex + direction;
    if (targetIndex < 0 || targetIndex >= sidebarTabOrder.length) return;
    if (sidebarSection(sidebarTabOrder[targetIndex]) !== sidebarSection(tabId))
      return;
    const nextOrder = [...sidebarTabOrder];
    const [moved] = nextOrder.splice(currentIndex, 1);
    nextOrder.splice(targetIndex, 0, moved);
    onUpdateSettings({ sidebarTabOrder: nextOrder });
  };
  const handleResetNavigation = () => {
    onUpdateSettings({
      sidebarTabOrder: DEFAULT_SIDEBAR_TAB_ORDER,
      sidebarHiddenTabs: [],
    });
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
    >
      <div className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2">
        <SectionHeading label="Accounts & Launch" />

        <BentoCard
          icon={<Users size={16} />}
          title="Primary Account"
          description="Used when no account is selected."
        >
          <CustomDropdown
            ariaLabel="Primary account"
            options={accountOptions}
            value={configuredPrimaryId ?? ""}
            onChange={handlePrimaryAccountChange}
            placeholder="Select primary account"
          />
          {!configuredPrimaryId && (
            <p className="mt-2 text-xs leading-relaxed text-[var(--color-text-secondary)]">
              {!automaticAccount
                ? "Add an account to use Automatic."
                : settings.privacyMode
                  ? "Automatic account hidden in Privacy Mode."
                  : `Automatic account: ${automaticAccount.displayName || automaticAccount.username}`}
            </p>
          )}
        </BentoCard>

        <BentoCard
          icon={<HardDrive size={16} />}
          title="Default Installation"
          description="Which Roblox client to launch games with."
        >
          <CustomDropdown
            ariaLabel="Default installation"
            options={installationOptions}
            value={settings.defaultInstallationPath || ""}
            onChange={handleDefaultInstallChange}
            placeholder="Select installation"
          />
        </BentoCard>

        <SectionHeading label="Privacy & Integrations" />

        <BentoCard
          colSpan={2}
          icon={<EyeOff size={16} />}
          title="Privacy Mode"
          description="Blur account names and avatars for streaming."
          action={
            <BentoToggle
              checked={settings.privacyMode}
              onChange={() =>
                onUpdateSettings({ privacyMode: !settings.privacyMode })
              }
              ariaLabel="Privacy Mode"
            />
          }
        />

        <BentoCard
          colSpan={2}
          icon={<Bell size={16} />}
          title="Discord Rich Presence"
          description="Share activity with the Discord desktop app. This is not Macro’s webhook reporting."
          action={
            <div className="flex items-center gap-3">
              <span
                role="status"
                className="text-xs text-[var(--color-text-secondary)]"
              >
                {status}
              </span>
              <BentoToggle
                checked={enabled}
                onChange={() => togglePresence.mutate(!enabled)}
                disabled={
                  presence.isPending ||
                  presence.isError ||
                  togglePresence.isPending
                }
                ariaLabel="Discord Rich Presence"
              />
            </div>
          }
        >
          {presence.isError && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={presence.isFetching}
              onClick={() => void presence.refetch()}
            >
              Retry Discord status
            </Button>
          )}
          {enabled && discordRPCState && !presence.isError && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2"
            >
              <div className="flex-1 flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[var(--color-text-secondary)]">
                  Presence Mode
                </label>
                <CustomDropdown
                  ariaLabel="Presence Mode"
                  options={[
                    {
                      value: "full",
                      label: "Detailed",
                      subLabel: "Roblox activity or the current Sentra tab",
                    },
                    {
                      value: "accounts",
                      label: "Accounts Only",
                      subLabel: "Shows how many accounts you manage",
                    },
                    {
                      value: "minimal",
                      label: "Minimal",
                      subLabel: "Shows 'Using Sentra'",
                    },
                  ]}
                  value={
                    discordRPCState.statusMode === "playing"
                      ? "full"
                      : discordRPCState.statusMode
                  }
                  disabled={
                    togglePresence.isPending || updateDiscordMode.isPending
                  }
                  onChange={(v) => {
                    if (v === "full" || v === "accounts" || v === "minimal")
                      updateDiscordMode.mutate(v);
                  }}
                  placeholder="Select mode"
                />
              </div>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                  Custom Details
                </span>
                <input
                  type="text"
                  aria-label="Custom Discord details"
                  maxLength={128}
                  placeholder="Optional; saves when you leave this field"
                  key={discordRPCState.customStatusText}
                  defaultValue={discordRPCState.customStatusText || ""}
                  onBlur={(e) => {
                    const text = e.target.value.trim() || null;
                    if (text !== (discordRPCState.customStatusText || null))
                      updateDiscordText.mutate(text);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  className="w-full bg-[var(--color-surface-hover)] border border-[var(--color-border)] rounded-md px-3 py-2 text-sm text-[var(--color-text-primary)] placeholder-[var(--color-text-muted)] focus:outline-none focus:border-[var(--accent-color)] transition-colors h-[34px]"
                />
              </label>
            </motion.div>
          )}
          {(togglePresence.error ||
            updateDiscordMode.error ||
            updateDiscordText.error) && (
            <p role="alert" className="mt-3 text-xs text-red-400">
              {
                (
                  togglePresence.error ||
                  updateDiscordMode.error ||
                  updateDiscordText.error
                )?.message
              }
            </p>
          )}
        </BentoCard>

        <SectionHeading label="Navigation" />

        <BentoCard
          colSpan={2}
          icon={<Users size={16} />}
          title="Sidebar Profile Card"
          description="Show quick profile in the sidebar."
          action={
            <BentoToggle
              checked={settings.showSidebarProfileCard}
              onChange={() =>
                onUpdateSettings({
                  showSidebarProfileCard: !settings.showSidebarProfileCard,
                })
              }
              ariaLabel="Sidebar Profile Card"
            />
          }
        />

        <BentoCard
          colSpan={2}
          icon={<PanelLeft size={16} />}
          title="Sidebar Tabs"
          description="Hide tabs and reorder them within each group."
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleResetNavigation}
              className="gap-2"
              aria-label="Reset sidebar tabs"
            >
              <RotateCcw size={14} />
              Reset
            </Button>
          }
        >
          <div className="max-h-[320px] overflow-y-auto styled-scrollbar -mr-1 pr-1">
            {sidebarTabs.map((tab, index) => {
              const isHidden = hiddenSidebarTabsSet.has(tab.id);
              const isLocked = LOCKED_SIDEBAR_TABS.includes(tab.id);
              const Icon = tab.icon;
              return (
                <div
                  key={tab.id}
                  className={`flex items-center justify-between gap-3 px-1 py-2 ${index > 0 && sidebarTabs[index - 1].section !== tab.section ? "mt-2 border-t border-[var(--color-border)] pt-3" : ""}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CustomCheckbox
                      checked={!isHidden || isLocked}
                      ariaLabel={`Show ${tab.label} in sidebar`}
                      disabled={isLocked}
                      onChange={() => handleToggleTabVisibility(tab.id)}
                    />
                    <Icon
                      size={15}
                      className="text-[var(--color-text-secondary)] flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--color-text-primary)]">
                        {tab.label}
                      </div>
                      <div className="flex items-center gap-1 text-2xs text-[var(--color-text-muted)]">
                        {isLocked ? (
                          <span className="text-[var(--accent-color-text)] font-medium">
                            Always visible
                          </span>
                        ) : isHidden ? (
                          <>
                            <EyeOff size={11} />
                            Hidden
                          </>
                        ) : (
                          <>
                            <Eye size={11} />
                            Visible
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => handleMoveTab(tab.id, -1)}
                      disabled={
                        index === 0 ||
                        sidebarTabs[index - 1].section !== tab.section
                      }
                      className="p-1.5 rounded-md border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-muted)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                      aria-label={`Move ${tab.label} up`}
                    >
                      <ChevronUp size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveTab(tab.id, 1)}
                      disabled={
                        index === sidebarTabs.length - 1 ||
                        sidebarTabs[index + 1].section !== tab.section
                      }
                      className="p-1.5 rounded-md border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-muted)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                      aria-label={`Move ${tab.label} down`}
                    >
                      <ChevronDown size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </BentoCard>
      </div>
    </motion.div>
  );
};
