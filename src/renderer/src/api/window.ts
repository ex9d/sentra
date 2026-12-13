import { getCurrentWindow } from "@tauri-apps/api/window";

export const desktopWindow = {
  isMain: () => getCurrentWindow().label === "main",
  minimize: () => getCurrentWindow().minimize(),
  toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  close: () => getCurrentWindow().close(),
  isMaximized: () => getCurrentWindow().isMaximized(),
  isFullscreen: () => getCurrentWindow().isFullscreen(),
  setFullscreen: (fullscreen: boolean) =>
    getCurrentWindow().setFullscreen(fullscreen),
  onResized: (handler: () => void) => getCurrentWindow().onResized(handler),
};
