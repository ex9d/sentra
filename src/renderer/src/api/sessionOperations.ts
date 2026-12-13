import type { NativeOperationMap } from "./configOperations";
import { accountIdFromReference, readConfig, writeConfig } from "./data";
import { legacySession } from "./events";
import { invokeNative, type LaunchTarget } from "./native";
export async function launchAccount(
  accountId: string,
  target: LaunchTarget,
  installPath?: string,
) {
  const session = await invokeNative("roblox_launch", {
    request: { accountId, target, installPath },
  });
  return { success: true, pid: session.process.pid, sessionId: session.id };
}
export async function launchGameRequest(request: {
  accountId: string;
  placeId: number | string;
  jobId?: string;
  friendId?: string | number;
  installPath?: string;
}) {
  const target: LaunchTarget = request.friendId
    ? { kind: "followUser", userId: Number(request.friendId) }
    : request.jobId
      ? {
          kind: "server",
          placeId: Number(request.placeId),
          jobId: request.jobId,
        }
      : { kind: "place", placeId: Number(request.placeId) };
  return launchAccount(request.accountId, target, request.installPath);
}
export const sessionOperations: NativeOperationMap = {
  launch_game: (
    credential: string,
    placeId: string | number,
    jobId?: string,
    friendId?: string | number,
    installPath?: string,
  ) =>
    launchGameRequest({
      accountId: accountIdFromReference(credential),
      placeId,
      jobId,
      friendId,
      installPath,
    }),
  launch_private_server: async (
    credential: string,
    placeId: number | string,
    input: string,
    installPath?: string,
  ) => {
    const accountId = accountIdFromReference(credential);
    if (/^https:\/\//i.test(input)) {
      const session = await invokeNative("roblox_launch_input", {
        accountId,
        input,
        installPath,
      });
      return { success: true, pid: session.process.pid, sessionId: session.id };
    }
    const token = input
      .replace(/^(?:privateServerLinkCode|accessCode):/i, "")
      .trim();
    const target: LaunchTarget = /^accessCode:/i.test(input)
      ? { kind: "privateAccess", placeId: Number(placeId), accessCode: token }
      : { kind: "privateLink", placeId: Number(placeId), linkCode: token };
    return launchAccount(accountId, target, installPath);
  },
  watcher_get_sessions: async () =>
    (await invokeNative("sessions_get", {}))
      .filter(
        (session) => session.status !== "stopped" && session.status !== "left",
      )
      .map(legacySession),
  watcher_get_session: async (id: string) => {
    const session = (await invokeNative("sessions_get", {})).find(
      (session) => session.id === id,
    );
    return session ? legacySession(session) : null;
  },
  watcher_get_config: () => readConfig("watcherConfig"),
  watcher_set_config: async (value: unknown) => {
    await writeConfig("watcherConfig", value);
    return readConfig("watcherConfig");
  },
  watcher_start: async () => {
    await writeConfig("watcherConfig", { enabled: true });
    return { success: true };
  },
  watcher_stop: async () => {
    await writeConfig("watcherConfig", { enabled: false });
    return { success: true };
  },
  watcher_remove_session: async (id: string, killProcess?: boolean) => {
    await invokeNative("session_action", {
      id,
      action: killProcess ? "stop" : "untrack",
    });
    return { success: true };
  },
  watcher_clear_all: async () => {
    for (const session of await invokeNative("sessions_get", {}))
      await invokeNative("session_action", {
        id: session.id,
        action: "untrack",
      });
    return { success: true };
  },
  watcher_get_events: () => invokeNative("system_info", { kind: "events" }),
  watcher_clear_events: async () => {
    await invokeNative("system_info", { kind: "clearEvents" });
    return { success: true };
  },
  watcher_auto_track_launch: async ({ accountId }: { accountId: string }) => {
    const sessions = await invokeNative("sessions_get", {});
    const session = sessions
      .filter((session) => session.accountId === accountId)
      .at(-1);
    if (!session)
      throw new Error(
        "The native launcher has not detected a client for this account",
      );
    return legacySession(session);
  },
  watcher_join_game: (accountId: string, placeId: number) =>
    launchAccount(accountId, { kind: "place", placeId }),
  watcher_join_private_server: (
    accountId: string,
    jobId: string,
    placeId: number,
  ) => launchAccount(accountId, { kind: "server", placeId, jobId }),
  watcher_rejoin_private_server: async (id: string, jobId: string) => {
    const session = (await invokeNative("sessions_get", {})).find(
      (session) => session.id === id,
    );
    if (!session) throw new Error("Session not found");
    await invokeNative("session_action", { id, action: "stop" });
    return launchAccount(session.accountId, {
      kind: "server",
      placeId: session.placeId,
      jobId,
    });
  },
  watcher_launch_game_with_url: async (
    accountId: string,
    _placeId: number,
    input: string,
  ) => {
    await invokeNative("roblox_launch_input", { accountId, input });
    return { success: true };
  },
};
