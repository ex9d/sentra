import {
  invokeNative,
  onNativeEvent,
  type InstallationProgress,
} from "./native";
import { nativeEvents } from "./events";
import { platform } from "./platform";

export const installationCompatibility = {
  async installRobloxVersion(
    binaryType: string,
    version: string,
    _destination?: string,
  ): Promise<string> {
    if (/studio/i.test(binaryType))
      throw new Error(
        "Managed Studio installation is not available. Select an existing Studio installation instead.",
      );
    const normalized = version.startsWith("version-")
      ? version
      : `version-${version}`;
    return new Promise<string>((resolve, reject) => {
      let identifier: string | undefined;
      const pending = new Map<string, InstallationProgress>();
      let settled = false;
      const stop = onNativeEvent((event) => {
        if (event.name === "installation-progress") {
          const progress = event.payload as InstallationProgress;
          if (!identifier) pending.set(progress.id, progress);
          else if (progress.id === identifier) receive(progress);
        }
        if (
          event.name === "storage-changed" &&
          (event.payload as { state: string }).state !== "ready"
        )
          finish(
            new Error(
              "Unlock Sentra to manage the installation. The native download can finish in the background.",
            ),
          );
      });
      const timeout = window.setTimeout(
        () =>
          finish(
            new Error(
              "The installer is still running. Check its status before starting another download.",
            ),
          ),
        30 * 60_000,
      );
      function finish(error?: Error, path?: string) {
        if (settled) return;
        settled = true;
        stop();
        window.clearTimeout(timeout);
        if (error) reject(error);
        else resolve(path!);
      }
      function receive(progress: InstallationProgress) {
        if (settled) return;
        nativeEvents.emit("install-progress", {
          status: progress.message,
          progress:
            progress.stage === "completed"
              ? 100
              : progress.totalBytes
                ? Math.min(
                    99,
                    Math.round(
                      (progress.downloadedBytes / progress.totalBytes) * 100,
                    ),
                  )
                : 0,
          detail: progress.message,
        });
        if (progress.stage === "completed" && progress.path)
          finish(undefined, progress.path);
        else if (progress.stage === "failed" || progress.stage === "cancelled")
          finish(new Error(progress.message));
      }
      void invokeNative("installation_manage", {
        action: "install",
        version: normalized,
      })
        .then((result) => {
          if (!result || typeof result !== "object" || !("id" in result))
            throw new Error("The native installer did not start");
          const progress = result as InstallationProgress;
          identifier = progress.id;
          receive(pending.get(identifier) ?? progress);
          pending.clear();
        })
        .catch((error) =>
          finish(
            error instanceof Error
              ? error
              : new Error("The native installer did not start"),
          ),
        );
    });
  },
  async uninstallRobloxVersion(path: string): Promise<void> {
    await invokeNative("installation_manage", { action: "remove", path });
  },
  async launchRobloxInstall(path: string): Promise<void> {
    await invokeNative("installation_command", { action: "launch", path });
  },
  async checkInstallationUpdate(binaryType: string, version: string) {
    const type = /studio/i.test(binaryType)
      ? platform.isMac
        ? "MacStudio"
        : "WindowsStudio64"
      : platform.isMac
        ? "MacPlayer"
        : "WindowsPlayer";
    const versions = await invokeNative("installation_versions", {});
    const latest = versions.find((entry) => entry.binaryType === type);
    if (!latest)
      throw new Error("No official release was returned for this installation");
    const latestVersion = latest.upload.replace(/^version-/, "");
    return {
      hasUpdate: latestVersion !== version.replace(/^version-/, ""),
      latestVersion,
    };
  },
};
