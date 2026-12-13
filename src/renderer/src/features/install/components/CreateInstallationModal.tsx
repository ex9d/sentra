import { api } from "@renderer/api";
import React, { useState, useEffect } from "react";
import { HardDrive, Loader2, Box, Laptop, FolderOpen, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
  DialogBody,
} from "@renderer/components/UI/dialogs/Dialog";
import CustomDropdown from "@renderer/components/UI/menus/CustomDropdown";
import { BinaryType } from "@renderer/types";
import { getApiType } from "../stores/useInstallationsStore";
interface CreateInstallationModalProps {
  isOpen: boolean;
  onClose: () => void;
  isMac: boolean;
  history: Record<string, string[]>;
  isInstalling: boolean;
  installProgress: {
    status: string;
    percent: number;
    detail: string;
  };
  onCreate: (
    name: string,
    type: BinaryType,
    version: string,
    channel: string,
    customPath?: string,
  ) => void;
  initialTab?: "auto" | "custom";
}
export const CreateInstallationModal: React.FC<
  CreateInstallationModalProps
> = ({
  isOpen,
  onClose,
  isMac,
  history,
  isInstalling,
  installProgress,
  onCreate,
  initialTab = "auto",
}) => {
  const [activeTab, setActiveTab] = useState<"auto" | "custom">(initialTab);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<BinaryType>(
    isMac ? BinaryType.MacPlayer : BinaryType.WindowsPlayer,
  );
  const [newVersion, setNewVersion] = useState("");
  const [newChannel, setNewChannel] = useState("live");
  const [customPath, setCustomPath] = useState("");
  const [freshHistory, setFreshHistory] =
    useState<Record<string, string[]>>(history);
  const availableVersions = freshHistory[getApiType(newType)] || [];
  useEffect(() => {
    if (isOpen && !isInstalling) {
      setActiveTab(initialTab);
      setNewName("");
      setNewType(isMac ? BinaryType.MacPlayer : BinaryType.WindowsPlayer);
      setNewVersion("");
      setNewChannel("live");
      setCustomPath("");
      (async () => {
        try {
          const freshData = await api.getDeployHistory(true);
          setFreshHistory(freshData);
        } catch (e) {
          console.error(
            "Failed to load deploy history:",
            e instanceof Error ? e.message : String(e),
          );
        }
      })();
    }
  }, [isOpen, isMac, isInstalling, initialTab]);
  const handleChoosePath = async () => {
    try {
      const path = await api.selectInstallationDirectory();
      if (path) {
        setCustomPath(path);
      }
    } catch (error) {
      console.error(
        "Failed to choose installation path:",
        error instanceof Error ? error.message : String(error),
      );
    }
  };
  const handleClearPath = () => {
    setCustomPath("");
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      return;
    }
    if (activeTab === "custom") {
      if (!customPath) {
        return;
      }
      onCreate(newName, newType, "", "", customPath);
    } else {
      const version = newVersion || availableVersions[0];
      if (!version) {
        return;
      }
      onCreate(newName, newType, version, newChannel, customPath || undefined);
    }
  };
  const binaryTypeOptions = isMac
    ? [BinaryType.MacPlayer, BinaryType.MacStudio]
    : [BinaryType.WindowsPlayer, BinaryType.WindowsStudio];
  return (
    <Dialog isOpen={isOpen} onClose={() => !isInstalling && onClose()}>
      <DialogContent aria-label="New Installation" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New Installation</DialogTitle>
          {!isInstalling && <DialogClose />}
        </DialogHeader>
        <DialogBody>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <label className="text-sm font-medium text-[var(--color-text-secondary)] pb-1 block">
                Name
              </label>
              <input
                aria-label="Installation name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. My Custom Version"
                className="w-full bg-[var(--color-surface-muted)] border border-[var(--color-border)] rounded-lg px-4 py-2.5 text-[var(--color-text-primary)] text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-app-bg)] transition-all placeholder:text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]"
              />
            </div>

            <div className="space-y-2">
              <label
                id="installation-type-label"
                className="text-sm font-medium text-[var(--color-text-secondary)] pb-1 block"
              >
                Type
              </label>
              <div
                role="group"
                aria-labelledby="installation-type-label"
                className="grid grid-cols-2 gap-3"
              >
                {binaryTypeOptions.map((type) => {
                  const isStudio =
                    type === BinaryType.WindowsStudio ||
                    type === BinaryType.MacStudio;
                  const isSelected = newType === type;
                  const selectedClasses = isStudio
                    ? "bg-blue-500/10 border-blue-500/50 text-blue-400"
                    : "bg-emerald-500/10 border-emerald-500/50 text-emerald-400";
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setNewType(type)}
                      className={`pressable flex items-center gap-3 p-3 rounded-lg border transition-all ${
                        isSelected
                          ? selectedClasses
                          : "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]"
                      }`}
                    >
                      {isStudio ? <Box size={20} /> : <Laptop size={20} />}
                      <span className="text-sm font-medium">
                        {isStudio ? "Studio" : "Player"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--color-border)]">
              <div className="flex gap-2 mb-4">
                <button
                  type="button"
                  onClick={() => setActiveTab("auto")}
                  className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeTab === "auto"
                      ? "bg-[var(--accent-color)] text-[var(--accent-color-foreground)]"
                      : "bg-[var(--color-surface-muted)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                  }`}
                >
                  Auto Install
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("custom")}
                  className={`flex-1 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeTab === "custom"
                      ? "bg-[var(--accent-color)] text-[var(--accent-color-foreground)]"
                      : "bg-[var(--color-surface-muted)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                  }`}
                >
                  Custom Path
                </button>
              </div>

              {activeTab === "auto" && (
                <div className="grid grid-cols-2 gap-4 space-y-4">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-[var(--color-text-secondary)] pb-1 block">
                      Version
                    </label>
                    {!history || Object.keys(history).length === 0 ? (
                      <div className="w-full px-4 py-2.5 rounded-lg bg-[var(--color-surface-muted)] border border-[var(--color-border)] text-[var(--color-text-muted)] text-sm flex items-center justify-center gap-2">
                        <Loader2 size={14} className="animate-spin" />
                        <span>Loading versions...</span>
                      </div>
                    ) : availableVersions.length === 0 ? (
                      <div className="w-full px-4 py-2.5 rounded-lg bg-[var(--color-surface-muted)] border border-[var(--color-border)] text-[var(--color-text-muted)] text-sm flex items-center justify-center">
                        No versions available for this type
                      </div>
                    ) : (
                      <CustomDropdown
                        ariaLabel="Version"
                        options={availableVersions.map((v) => ({
                          value: v,
                          label: v,
                          subLabel:
                            v === availableVersions[0] ? "(Latest)" : undefined,
                        }))}
                        value={newVersion}
                        onChange={setNewVersion}
                        placeholder="Latest"
                        buttonClassName="bg-[var(--color-surface-muted)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] rounded-lg px-4 py-2.5 text-[var(--color-text-primary)] text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-app-bg)]"
                      />
                    )}
                  </div>
                  <div className="space-y-2">
                    <label
                      htmlFor="installation-channel"
                      className="text-sm font-medium text-[var(--color-text-secondary)] pb-1 block"
                    >
                      Channel
                    </label>
                    <input
                      id="installation-channel"
                      type="text"
                      readOnly
                      title="Managed downloads use the official live channel"
                      value={newChannel}
                      onChange={(e) => setNewChannel(e.target.value)}
                      placeholder="live"
                      className="w-full bg-[var(--color-surface-muted)] border border-[var(--color-border)] rounded-lg px-4 py-2.5 text-[var(--color-text-primary)] text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-app-bg)] transition-all placeholder:text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]"
                    />
                  </div>
                </div>
              )}

              {activeTab === "custom" && (
                <div className="space-y-3">
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Select the path to your existing Roblox installation
                  </p>
                  {!customPath ? (
                    <button
                      type="button"
                      onClick={handleChoosePath}
                      className="w-full px-4 py-2.5 rounded-lg bg-[var(--color-surface-muted)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] transition-colors text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] flex items-center justify-center gap-2"
                    >
                      <FolderOpen size={14} />
                      Choose Roblox Installation Folder
                    </button>
                  ) : (
                    <div className="p-3 rounded-lg bg-[var(--color-surface-muted)] border border-[var(--color-border)]/50 flex items-center justify-between">
                      <div className="flex-1 text-sm truncate text-[var(--color-text-secondary)] flex items-center gap-2">
                        <FolderOpen
                          size={14}
                          className="text-[var(--accent-color-text)] flex-shrink-0"
                        />
                        <span className="truncate">{customPath}</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearPath}
                        className="p-1 ml-2 hover:bg-red-500/10 text-red-400 hover:text-red-300 rounded transition-colors flex-shrink-0"
                        title="Clear selection"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={
                isInstalling ||
                !newName ||
                (activeTab === "custom"
                  ? !customPath
                  : !history ||
                    Object.keys(history).length === 0 ||
                    (availableVersions.length === 0 &&
                      !newVersion &&
                      newChannel !== "live"))
              }
              className={`pressable w-full flex items-center justify-center gap-2 bg-[var(--accent-color)] hover:bg-[var(--accent-color-muted)] text-[var(--accent-color-foreground)] font-bold rounded-lg transition-all border border-[var(--accent-color-border)] shadow-[0_10px_30px_var(--accent-color-shadow)] disabled:opacity-50 disabled:cursor-not-allowed ${isInstalling ? "py-4" : "py-3"}`}
            >
              {isInstalling ? (
                <div className="w-full flex flex-col items-center gap-2 px-4">
                  <div className="flex items-center gap-2 text-sm">
                    <Loader2 size={16} className="animate-spin" />
                    <span>
                      {installProgress.status} ({installProgress.percent}%)
                    </span>
                  </div>
                  <div className="w-full h-1 bg-[var(--accent-color-foreground)]/20 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[var(--accent-color-foreground)] transition-all duration-300"
                      style={{ width: `${installProgress.percent}%` }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <HardDrive size={18} />
                  <span>
                    {activeTab === "custom" ? "Add Installation" : "Install"}
                  </span>
                </>
              )}
            </button>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
};
