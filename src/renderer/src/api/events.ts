import { onNativeEvent, type NativeSession } from "./native";
type Listener = (...args: any[]) => void;
const listeners = new Map<string, Set<Listener>>();
let stopListening: (() => void) | undefined;
export function legacySession(session: NativeSession) {
  return {
    id: session.id,
    accountId: session.accountId,
    username: session.username,
    userId: session.userId,
    placeId: session.placeId,
    jobId: session.jobId ?? undefined,
    pid: session.process.pid,
    logFile: session.logFile ?? "",
    lastLogSize: 0,
    lastUpdate: session.startedAt,
    lastStartTime: session.startedAt,
    cpuPercent: session.process.cpuPercent,
    memoryBytes: session.process.memoryBytes,
    antiAfkEnabled: session.antiAfkEnabled,
    lastAntiAfkAt: session.lastAntiAfkAt ?? undefined,
    status:
      session.status === "restarting" || session.status === "stopping"
        ? session.status
        : ["crashed", "failed", "disconnected"].includes(session.status)
          ? "crashed"
          : "running",
    restartCount: session.restartCount,
    restartAttempts: session.restartAttempts,
    lastCrashReason: session.lastError ?? undefined,
  };
}
function startListening() {
  if (stopListening) return;
  stopListening = onNativeEvent((event) => {
    nativeEvents.emit(event.name, event.payload);
    if (event.name === "watcher-event")
      nativeEvents.emit("watcher:event", event.payload);
    if (event.name === "sessions-changed")
      nativeEvents.emit(
        "watcher:sessions-updated",
        (event.payload as NativeSession[])
          .filter((session) => !["stopped", "left"].includes(session.status))
          .map(legacySession),
      );
  });
}
export const nativeEvents = {
  on(name: string, listener: Listener): () => void {
    const entries = listeners.get(name) ?? new Set<Listener>();
    entries.add(listener);
    listeners.set(name, entries);
    startListening();
    return () => nativeEvents.removeListener(name, listener);
  },
  removeListener(name: string, listener: Listener): void {
    const entries = listeners.get(name);
    entries?.delete(listener);
    if (!entries?.size) listeners.delete(name);
    if (!listeners.size) {
      stopListening?.();
      stopListening = undefined;
    }
  },
  emit(name: string, payload: unknown): void {
    for (const listener of listeners.get(name) ?? [])
      listener(undefined, payload);
  },
};
