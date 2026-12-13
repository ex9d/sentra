import type { Bootstrap } from "./native";
const detected = /Mac/i.test(navigator.platform)
  ? "darwin"
  : /Win/i.test(navigator.platform)
    ? "win32"
    : "linux";
export const platform = {
  platform: detected,
  get isMac() {
    return this.platform === "darwin";
  },
  get isWindows() {
    return this.platform === "win32";
  },
  get isLinux() {
    return this.platform === "linux";
  },
};
export function setNativePlatform(bootstrap: Bootstrap): void {
  platform.platform =
    bootstrap.platform === "macos"
      ? "darwin"
      : bootstrap.platform === "windows"
        ? "win32"
        : bootstrap.platform;
}
