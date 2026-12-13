import { platform } from "@renderer/api/platform";
import { nativeEvents } from "@renderer/api/events";
import { api } from "@renderer/api";
import React, { useState, useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import { FolderOpen, Settings2, Trash2, RefreshCw } from "lucide-react";
import { RobloxInstallation, BinaryType } from "@renderer/types";
import GenericContextMenu from "@renderer/components/UI/menus/GenericContextMenu";
import ConfirmModal from "@renderer/components/UI/dialogs/ConfirmModal";
import { useNotification } from "@renderer/features/system/stores/useSnackbarStore";
import {
  useInstallationsStore,
  useInstallations,
  useDeployHistory,
  getApiType,
} from "./stores/useInstallationsStore";
import type { DetectedInstallation } from "@shared/ipc-schemas/system";
import { InstallationsHeader } from "./components/InstallationsHeader";
import { InstallationList } from "./components/InstallationList";
import { CreateInstallationModal } from "./components/CreateInstallationModal";
import { CustomizeInstallationModal } from "./components/CustomizeInstallationModal";
import { UnifiedInstallation } from "./types";
const isMac = platform?.isMac ?? false;
const InstallTab: React.FC = () => {
  const { showNotification } = useNotification();
  const installations = useInstallations();
  const history = useDeployHistory();
  const {
    addInstallation,
    updateInstallation,
    removeInstallation,
    setDeployHistory,
  } = useInstallationsStore();
  const [showNewModal, setShowNewModal] = useState(false);
  const [modalInitialTab, setModalInitialTab] = useState<"auto" | "custom">(
    "auto",
  );
  const [showConfigModal, setShowConfigModal] =
    useState<UnifiedInstallation | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    position: {
      x: number;
      y: number;
    } | null;
    install: UnifiedInstallation | null;
  }>({ position: null, install: null });
  const [isInstalling, setIsInstalling] = useState(false);
  const [isVerifying, setIsVerifying] = useState<string | null>(null);
  const [installProgress, setInstallProgress] = useState({
    status: "",
    percent: 0,
    detail: "",
  });
  const [detectedInstallations, setDetectedInstallations] = useState<
    DetectedInstallation[]
  >([]);
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
    isDangerous?: boolean;
    confirmText?: string;
  }>({
    isOpen: false,
    title: "",
    message: "",
    onConfirm: () => {},
    isDangerous: false,
  });
  useEffect(() => {
    api.getDeployHistory(true).then(setDeployHistory).catch(console.error);
  }, [setDeployHistory]);
  useEffect(() => {
    const detectInstallations = async () => {
      try {
        const detected = await api.detectDefaultInstallations();
        setDetectedInstallations(detected || []);
      } catch (e) {
        console.error(
          "Failed to update detections:",
          e instanceof Error ? e.message : String(e),
        );
      }
    };
    detectInstallations();
  }, []);
  const handleRefresh = async () => {
    try {
      const history = await api.getDeployHistory(true);
      setDeployHistory(history);
      const detected = await api.detectDefaultInstallations();
      setDetectedInstallations(detected || []);
      showNotification("Refreshed successfully", "success");
    } catch (_e) {
      showNotification("Failed to refresh", "error");
    }
  };
  const filteredDetectedInstallations = useMemo(() => {
    const userPaths = new Set(installations.map((i) => i.path.toLowerCase()));
    return detectedInstallations.filter(
      (d) => !userPaths.has(d.path.toLowerCase()),
    );
  }, [detectedInstallations, installations]);
  const allInstallations = useMemo((): UnifiedInstallation[] => {
    const userInstalls: UnifiedInstallation[] = installations.map(
      (install) => ({
        id: install.id,
        name: install.name,
        binaryType: install.binaryType,
        version:
          install.version ||
          (
            install.path.split(/[\\/]/).filter(Boolean).pop() || "custom"
          ).replace(/^version-/i, ""),
        channel: install.channel,
        path: install.path,
        status: install.status,
        isSystem: false,
        managed: detectedInstallations.some(
          (entry) => entry.path === install.path && entry.managed,
        ),
        original: install,
        detected: null,
      }),
    );
    const detectedInstalls: UnifiedInstallation[] =
      filteredDetectedInstallations.map((detected) => ({
        id: `detected-${detected.path}`,
        name:
          detected.binaryType === BinaryType.WindowsStudio ||
          detected.binaryType === BinaryType.MacStudio
            ? "Studio"
            : "Player",
        binaryType: detected.binaryType as BinaryType,
        version: detected.version,
        channel: "Default",
        path: detected.path,
        status: "Ready" as const,
        isSystem: !detected.managed,
        managed: detected.managed,
        original: null,
        detected: detected,
      }));
    return [...userInstalls, ...detectedInstalls];
  }, [installations, filteredDetectedInstallations, detectedInstallations]);
  const handleCreate = async (
    name: string,
    type: BinaryType,
    version: string,
    channel: string,
    customPath?: string,
  ) => {
    if (!customPath && !version) {
      showNotification("No version selected or available", "error");
      return;
    }
    if (customPath && !customPath.trim()) {
      showNotification("Select a Roblox installation folder", "error");
      return;
    }
    setIsInstalling(true);
    setInstallProgress({ status: "Starting...", percent: 0, detail: "" });
    const apiType = getApiType(type);
    const onProgress = (_: any, { status, progress, detail }: any) => {
      setInstallProgress({ status, percent: progress, detail: detail || "" });
    };
    nativeEvents.on("install-progress", onProgress);
    try {
      let path: string | null = null;
      if (customPath) {
        path = customPath;
      } else {
        path = await api.installRobloxVersion(apiType, version);
      }
      if (path) {
        let customVersion = version;
        if (customPath) {
          const folderName =
            customPath.split(/[\\/]/).filter(Boolean).pop() || "custom";
          customVersion = folderName.toLowerCase().startsWith("version-")
            ? folderName.replace(/^version-/i, "")
            : "Custom Build";
        }
        const newInstall: RobloxInstallation = {
          id: Math.random().toString(36).slice(2, 11),
          name: name,
          binaryType: type,
          version: customVersion,
          channel: customPath ? "custom" : channel,
          path: path,
          lastUpdated: new Date().toISOString().split("T")[0],
          status: "Ready",
        };
        addInstallation(newInstall);
        setDetectedInstallations(await api.detectDefaultInstallations());
        setShowNewModal(false);
        showNotification("Installation created successfully", "success");
      } else {
        showNotification(
          "Installation failed. Check console for details.",
          "error",
        );
      }
    } catch (err) {
      console.error(err);
      showNotification("Installation error: " + err, "error");
    } finally {
      nativeEvents.removeListener("install-progress", onProgress);
      setIsInstalling(false);
    }
  };
  const handleDelete = (install: UnifiedInstallation) => {
    if (!install.managed) {
      showNotification(
        "Only Sentra-managed installations can be deleted here",
        "error",
      );
      return;
    }
    const message = install.isSystem
      ? `This will remove the default Roblox installation detected at "${install.path}". This action cannot be undone.`
      : `Are you sure you want to delete "${install.name}"? This action cannot be undone.`;
    setConfirmModal({
      isOpen: true,
      title: "Delete Installation",
      message,
      isDangerous: true,
      confirmText: "Delete",
      onConfirm: async () => {
        try {
          await api.uninstallRobloxVersion(install.path);
          showNotification("Installation deleted", "success");
        } catch (e) {
          console.error("Uninstall failed", e);
          showNotification(
            e instanceof Error
              ? e.message
              : "Failed to delete installation files",
            "error",
          );
          return;
        }
        setDetectedInstallations((previous) =>
          previous.filter((entry) => entry.path !== install.path),
        );
        removeInstallation(install.id);
      },
    });
  };
  const handleLaunch = async (install: UnifiedInstallation) => {
    showNotification("Launching Roblox...", "info");
    try {
      await api.launchRobloxInstall(install.path);
      showNotification("Roblox launched successfully", "success");
    } catch (e) {
      showNotification("Failed to launch: " + e, "error");
    }
  };
  const handleOpenLocation = async (install: UnifiedInstallation) => {
    try {
      await api.openRobloxFolder(install.path);
    } catch (e) {
      showNotification("Failed to open folder: " + e, "error");
    }
  };
  const handleVerify = (install: UnifiedInstallation) => {
    const binaryType = install.original?.binaryType ?? install.binaryType;
    setConfirmModal({
      isOpen: true,
      title: "Verify Files",
      message:
        "This will reinstall the current version to verify and fix any missing files. This process may take a few minutes. Continue?",
      isDangerous: false,
      confirmText: "Verify",
      onConfirm: async () => {
        setIsVerifying(install.id);
        setInstallProgress({ status: "Verifying...", percent: 0, detail: "" });
        const onProgress = (_: any, { status, progress, detail }: any) => {
          setInstallProgress({
            status,
            percent: progress,
            detail: detail || "",
          });
        };
        nativeEvents.on("install-progress", onProgress);
        try {
          await api.verifyRobloxFiles(
            getApiType(binaryType),
            install.version,
            install.path,
          );
          if (!install.isSystem) {
            updateInstallation(install.id, {
              lastUpdated: new Date().toISOString().split("T")[0],
              status: "Ready",
            });
          }
          showNotification("Verification complete!", "success");
        } catch (e) {
          showNotification("Verification failed: " + e, "error");
        } finally {
          nativeEvents.removeListener("install-progress", onProgress);
          setIsVerifying(null);
        }
      },
    });
  };
  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
        className="flex flex-col h-full bg-[var(--color-app-bg)] overflow-hidden text-[var(--color-text-secondary)]"
      >
        <InstallationsHeader
          count={allInstallations.length}
          onRefresh={handleRefresh}
          onNew={() => {
            setModalInitialTab("auto");
            setShowNewModal(true);
          }}
          isMac={isMac}
        />

        <div className="flex-1 overflow-y-auto p-8 scrollbar-thin">
          <div className="bg-[var(--color-surface)]/50 backdrop-blur-md border border-[var(--color-border)] rounded-2xl shadow-xl p-6 h-full flex flex-col">
            <InstallationList
              installations={allInstallations}
              isVerifying={isVerifying}
              installProgress={installProgress}
              onLaunch={handleLaunch}
              onContextMenu={(e, install) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setContextMenu({
                  position: { x: rect.right, y: rect.bottom + 4 },
                  install: install,
                });
              }}
            />
          </div>
        </div>
      </motion.div>

      <CreateInstallationModal
        isOpen={showNewModal}
        onClose={() => setShowNewModal(false)}
        isMac={isMac}
        history={history}
        isInstalling={isInstalling}
        installProgress={installProgress}
        onCreate={handleCreate}
        initialTab={modalInitialTab}
      />

      <CustomizeInstallationModal
        isOpen={!!showConfigModal}
        onClose={() => setShowConfigModal(null)}
        install={showConfigModal}
      />

      <GenericContextMenu
        position={contextMenu.position}
        onClose={() => setContextMenu({ position: null, install: null })}
        sections={
          contextMenu.install
            ? [
                {
                  items: [
                    {
                      label: "Open Location",
                      icon: <FolderOpen size={14} />,
                      onClick: () =>
                        contextMenu.install &&
                        handleOpenLocation(contextMenu.install),
                    },
                    {
                      label: "Customize",
                      icon: <Settings2 size={14} />,
                      onClick: () =>
                        contextMenu.install &&
                        setShowConfigModal(contextMenu.install),
                    },
                    {
                      label: "Verify Files",
                      icon: <RefreshCw size={14} />,
                      onClick: () =>
                        contextMenu.install &&
                        handleVerify(contextMenu.install),
                    },
                  ],
                },
                {
                  items: [
                    {
                      label: "Delete",
                      disabled: !contextMenu.install?.managed,
                      icon: <Trash2 size={14} />,
                      onClick: () =>
                        contextMenu.install &&
                        handleDelete(contextMenu.install),
                      variant: "danger" as const,
                    },
                  ],
                },
              ]
            : []
        }
      />

      <ConfirmModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        isDangerous={confirmModal.isDangerous}
        confirmText={confirmModal.confirmText}
      />
    </>
  );
};
export default InstallTab;
