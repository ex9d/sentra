import { z } from "zod";
import { callApi } from "../call";
import { nativeEvents } from "../events";
const watcherSessionSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  username: z.string(),
  displayName: z.string().optional(),
  userId: z.string(),
  avatarUrl: z.string().optional(),
  placeId: z.number(),
  jobId: z.string().optional(),
  friendId: z.string().optional(),
  pid: z.number(),
  logFile: z.string(),
  lastLogSize: z.number(),
  lastUpdate: z.number(),
  lastStartTime: z.number().optional(),
  cpuPercent: z.number().optional(),
  memoryBytes: z.number().optional(),
  antiAfkEnabled: z.boolean().optional(),
  lastAntiAfkAt: z.number().optional(),
  status: z.enum(["running", "crashed", "restarting", "stopping"]),
  restartCount: z.number(),
  restartAttempts: z.number(),
  lastCrashTime: z.number().optional(),
  lastCrashReason: z.string().optional(),
  launchConfig: z
    .object({
      cookie: z.string(),
      placeId: z.union([z.string(), z.number()]),
      jobId: z.string().optional(),
      friendId: z.union([z.string(), z.number()]).optional(),
      installPath: z.string().optional(),
    })
    .optional(),
});
const watcherConfigSchema = z.object({
  enabled: z.boolean(),
  autoRestart: z.boolean(),
  restartDelaySeconds: z.number(),
  checkIntervalMs: z.number(),
  logCheckIntervalMs: z.number(),
  enableRAMLimiter: z.boolean().optional(),
  ramLimitMB: z.number().optional(),
  enableRAMCleanupAttempts: z.boolean().optional(),
  enableClientTimeout: z.boolean().optional(),
  clientTimeoutSeconds: z.number().optional(),
  enableCPULimiter: z.boolean().optional(),
  cpuLimitPercent: z.number().optional(),
});
const watcherEventSchema = z.object({
  timestamp: z.number(),
  type: z.enum([
    "session-started",
    "session-crashed",
    "session-restarted",
    "session-restarting",
    "session-stopped",
    "anti-afk-sent",
    "anti-afk-paused",
    "error",
  ]),
  sessionId: z.string(),
  username: z.string(),
  message: z.string(),
  details: z.any().optional(),
});
export const watcherApi = {
  getSessions: () =>
    callApi("watcher_get_sessions", z.array(watcherSessionSchema)),
  getSession: (sessionId: string) =>
    callApi("watcher_get_session", watcherSessionSchema.nullable(), sessionId),
  start: () => callApi("watcher_start", z.object({ success: z.boolean() })),
  stop: () => callApi("watcher_stop", z.object({ success: z.boolean() })),
  removeSession: (sessionId: string, killProcess?: boolean) =>
    callApi(
      "watcher_remove_session",
      z.object({ success: z.boolean() }),
      sessionId,
      killProcess,
    ),
  getConfig: () => callApi("watcher_get_config", watcherConfigSchema),
  setConfig: (
    config: Partial<{
      enabled: boolean;
      autoRestart: boolean;
      restartDelaySeconds: number;
      checkIntervalMs: number;
      logCheckIntervalMs: number;
    }>,
  ) => callApi("watcher_set_config", watcherConfigSchema, config),
  getEvents: () => callApi("watcher_get_events", z.array(watcherEventSchema)),
  clearEvents: () =>
    callApi("watcher_clear_events", z.object({ success: z.boolean() })),
  clearAll: () =>
    callApi("watcher_clear_all", z.object({ success: z.boolean() })),
  onSessionCrashed: (
    callback: (data: {
      sessionId: string;
      username: string;
      reason: string;
    }) => void,
  ) => {
    const handler = (_event: unknown, data: any) => {
      callback(data);
    };
    nativeEvents.on("watcher:session-crashed", handler);
    return () => {
      nativeEvents.removeListener("watcher:session-crashed", handler);
    };
  },
  onSessionRestarted: (
    callback: (data: {
      sessionId: string;
      username: string;
      restartCount: number;
    }) => void,
  ) => {
    const handler = (_event: unknown, data: any) => {
      callback(data);
    };
    nativeEvents.on("watcher:session-restarted", handler);
    return () => {
      nativeEvents.removeListener("watcher:session-restarted", handler);
    };
  },
  onEvent: (
    callback: (event: {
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
    }) => void,
  ) => {
    const handler = (_event: unknown, watcherEvent: any) => {
      callback(watcherEvent);
    };
    nativeEvents.on("watcher:event", handler);
    return () => {
      nativeEvents.removeListener("watcher:event", handler);
    };
  },
  autoTrackLaunchedGame: (
    accountId: string,
    username: string,
    userId: string,
    placeId: number,
    launchConfig?: any,
    displayName?: string,
    avatarUrl?: string,
  ) =>
    callApi("watcher_auto_track_launch", z.any(), {
      accountId,
      username,
      userId,
      placeId,
      launchConfig,
      displayName,
      avatarUrl,
    }),
  joinPrivateServer: (accountId: string, jobId: string, placeId: number) =>
    callApi(
      "watcher_join_private_server",
      z.object({ success: z.boolean() }),
      accountId,
      jobId,
      placeId,
    ),
  joinGame: (accountId: string, placeId: number) =>
    callApi(
      "watcher_join_game",
      z.object({ success: z.boolean() }),
      accountId,
      placeId,
    ),
  rejoinPrivateServer: (sessionId: string, jobId: string) =>
    callApi(
      "watcher_rejoin_private_server",
      z.object({ success: z.boolean() }),
      sessionId,
      jobId,
    ),
  launchGameWithUrl: (accountId: string, placeId: number, url: string) =>
    callApi(
      "watcher_launch_game_with_url",
      z.object({ success: z.boolean() }),
      accountId,
      placeId,
      url,
    ),
  onSessionsUpdated: (
    callback: (sessions: z.infer<typeof watcherSessionSchema>[]) => void,
  ) => {
    const handler = (_event: unknown, sessions: any) => {
      callback(sessions);
    };
    nativeEvents.on("watcher:sessions-updated", handler);
    return () => {
      nativeEvents.removeListener("watcher:sessions-updated", handler);
    };
  },
};
