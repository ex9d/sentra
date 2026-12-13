import { api } from "@renderer/api";
import { nativeEvents } from "@renderer/api/events";
import { useState, useEffect, useCallback, useRef } from "react";
export interface WatcherSession {
  id: string;
  accountId: string;
  username: string;
  displayName?: string;
  userId: string;
  avatarUrl?: string;
  placeId: number;
  jobId?: string;
  friendId?: string;
  pid: number;
  logFile: string;
  lastLogSize: number;
  lastUpdate: number;
  status: "running" | "crashed" | "restarting" | "stopping";
  restartCount: number;
  restartAttempts: number;
  lastCrashTime?: number;
  lastCrashReason?: string;
  lastStartTime?: number;
  cpuPercent?: number;
  memoryBytes?: number;
  antiAfkEnabled?: boolean;
  lastAntiAfkAt?: number;
  launchConfig?: {
    cookie: string;
    placeId?: number | string;
    jobId?: string;
    friendId?: string | number;
    installPath?: string;
  };
}
export interface WatcherConfig {
  enabled: boolean;
  autoRestart: boolean;
  restartDelaySeconds: number;
  checkIntervalMs: number;
  logCheckIntervalMs: number;
  enableRAMLimiter?: boolean;
  ramLimitMB?: number;
  enableClientTimeout?: boolean;
  clientTimeoutSeconds?: number;
  enableCPULimiter?: boolean;
  cpuLimitPercent?: number;
}
export interface WatcherEvent {
  timestamp: number;
  type:
    | "session-started"
    | "session-crashed"
    | "session-restarted"
    | "session-restarting"
    | "session-stopped"
    | "anti-afk-sent"
    | "anti-afk-paused"
    | "error";
  sessionId: string;
  username: string;
  message: string;
  details?: any;
}
export function useWatcher() {
  const [sessions, setSessions] = useState<WatcherSession[]>([]);
  const [config, setConfig] = useState<WatcherConfig>({
    enabled: false,
    autoRestart: false,
    restartDelaySeconds: 10,
    checkIntervalMs: 5000,
    logCheckIntervalMs: 2000,
  });
  const [events, setEvents] = useState<WatcherEvent[]>([]);
  const [isWatching, setIsWatching] = useState(false);
  const [currentStatus, setCurrentStatus] = useState<string>("loading");
  const [reloadVersion, setReloadVersion] = useState(0);
  const cleanupListenersRef = useRef<Array<() => void>>([]);
  const normalizeSessions = useCallback((sessionList: WatcherSession[]) => {
    const sessionsById = new Map<string, WatcherSession>();
    for (const session of sessionList) {
      sessionsById.set(session.id, session);
    }
    return Array.from(sessionsById.values());
  }, []);
  useEffect(() => {
    let active = true;
    let receivedSessions = false;
    setCurrentStatus("loading");
    const initializeWatcher = async () => {
      try {
        const [initialSessions, initialConfig, initialEvents] =
          await Promise.all([
            api.getSessions(),
            api.getConfig(),
            api.getEvents(),
          ]);
        if (!active) return;
        if (!receivedSessions) setSessions(normalizeSessions(initialSessions));
        setConfig(initialConfig);
        setEvents((current) => {
          const merged = new Map<string, WatcherEvent>();
          for (const event of [...initialEvents, ...current]) {
            merged.set(
              JSON.stringify([
                event.timestamp,
                event.type,
                event.sessionId,
                event.message,
              ]),
              event,
            );
          }
          return [...merged.values()]
            .sort((left, right) => left.timestamp - right.timestamp)
            .slice(-1000);
        });
        setIsWatching(initialConfig.enabled);
        setCurrentStatus("ready");
      } catch (error) {
        console.error("[Watcher] Error initializing:", error);
        if (active) setCurrentStatus("error");
      }
    };
    initializeWatcher();
    const unlistenEvent = api.onEvent((event: WatcherEvent) => {
      if (!active) return;
      setEvents((prev) => [...prev, event].slice(-1000));
    });
    const unlistenSessionsUpdated = api.onSessionsUpdated(
      (updatedSessions: WatcherSession[]) => {
        if (!active) return;
        receivedSessions = true;
        setSessions(normalizeSessions(updatedSessions));
      },
    );
    const unlistenCrashed = api.onSessionCrashed(
      (data: { sessionId: string; username: string; reason: string }) => {
        if (!active) return;
        setSessions((prev) =>
          prev.map((s) =>
            s.id === data.sessionId
              ? {
                  ...s,
                  status: "crashed",
                  lastCrashTime: Date.now(),
                  lastCrashReason: data.reason,
                }
              : s,
          ),
        );
      },
    );
    const unlistenRestarted = api.onSessionRestarted(
      (data: { sessionId: string; username: string; restartCount: number }) => {
        if (!active) return;
        setSessions((prev) =>
          prev.map((s) =>
            s.id === data.sessionId
              ? {
                  ...s,
                  status: "running",
                  restartCount: data.restartCount,
                  lastStartTime: Date.now(),
                  lastCrashReason: undefined,
                }
              : s,
          ),
        );
      },
    );
    const unlistenProfile = nativeEvents.on("config-changed", (_, change) => {
      if (active && change?.key === "robloxSettings") {
        setReloadVersion((current) => current + 1);
      }
    });
    cleanupListenersRef.current = [
      unlistenEvent,
      unlistenSessionsUpdated,
      unlistenCrashed,
      unlistenRestarted,
      unlistenProfile,
    ];
    return () => {
      active = false;
      cleanupListenersRef.current.forEach((fn) => fn());
    };
  }, [normalizeSessions, reloadVersion]);
  const reload = useCallback(
    () => setReloadVersion((current) => current + 1),
    [],
  );
  const startWatching = useCallback(async () => {
    try {
      await api.start();
      setIsWatching(true);
      setConfig((current) => ({ ...current, enabled: true }));
    } catch (error) {
      console.error("[Watcher] Error starting watcher:", error);
      throw error;
    }
  }, []);
  const stopWatching = useCallback(async () => {
    try {
      await api.stop();
      setIsWatching(false);
      setConfig((current) => ({ ...current, enabled: false }));
    } catch (error) {
      console.error("[Watcher] Error stopping watcher:", error);
      throw error;
    }
  }, []);
  const addSession = useCallback(
    async (sessionData: Omit<WatcherSession, "id">) => {
      try {
        const newSession = await api.autoTrackLaunchedGame(
          sessionData.accountId,
          sessionData.username,
          sessionData.userId,
          sessionData.placeId,
        );
        setSessions((prev) => normalizeSessions([...prev, newSession]));
        return newSession;
      } catch (error) {
        console.error("[Watcher] Error adding session:", error);
        throw error;
      }
    },
    [normalizeSessions],
  );
  const removeSession = useCallback(
    async (sessionId: string, killProcess?: boolean) => {
      try {
        await api.removeSession(sessionId, killProcess);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      } catch (error) {
        console.error("[Watcher] Error removing session:", error);
        throw error;
      }
    },
    [],
  );
  const updateConfig = useCallback(
    async (newConfig: Partial<WatcherConfig>) => {
      try {
        const updated = await api.setConfig(newConfig);
        setConfig(updated);
        setIsWatching(updated.enabled);
      } catch (error) {
        console.error("[Watcher] Error updating config:", error);
        throw error;
      }
    },
    [],
  );
  const clearEvents = useCallback(async () => {
    try {
      await api.clearEvents();
      setEvents([]);
    } catch (error) {
      console.error("[Watcher] Error clearing events:", error);
      throw error;
    }
  }, []);
  return {
    sessions,
    config,
    events,
    isWatching,
    currentStatus,
    reload,
    startWatching,
    stopWatching,
    addSession,
    removeSession,
    updateConfig,
    clearEvents,
  };
}
