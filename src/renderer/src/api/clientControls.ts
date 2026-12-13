import { invokeNative } from "./native";

export function controlClientWindow(
  action: "focus" | "minimize" | "restore" | "minimizeAll" | "restoreAll",
  sessionId?: string,
): Promise<unknown> {
  return invokeNative("window_command", { action, sessionId });
}

export function setClientAntiAfk(
  sessionId: string,
  enabled: boolean,
): Promise<void> {
  return invokeNative("session_action", {
    id: sessionId,
    action: enabled ? "antiAfkEnable" : "antiAfkDisable",
  });
}
